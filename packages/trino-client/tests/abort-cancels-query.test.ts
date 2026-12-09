import { setupServer } from "msw/node"
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { TrinoCancellationError, TrinoTimeoutError } from "../src"
import type { QueryResult } from "../src"
import { baseStats, createClient, mockUrl, pagedQuery, wait } from "./helpers"

const server = setupServer()

// A large result page takes time to download; the abort or the deadline can
// hit while the body is read, after fetch() has resolved (live probe). This
// stub stands in for fetch: the page body sends a few bytes, then stalls until
// the request signal aborts and fails with its reason, as fetch does.
function stubSlowBodyFetch() {
  const calls = { deleted: [] as string[], pageRequests: 0 }
  const encoder = new TextEncoder()
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const method = init?.method ?? "GET"
    if (method === "DELETE") {
      calls.deleted.push(new URL(String(input)).pathname)
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    if (method === "POST") {
      return Promise.resolve(
        Response.json({
          id: "q1",
          infoUri: `${mockUrl}/ui/query.html?q1`,
          nextUri: `${mockUrl}/v1/statement/q1/1`,
          stats: baseStats,
          warnings: [],
        } satisfies QueryResult)
      )
    }
    calls.pageRequests += 1
    const signal = init?.signal ?? undefined
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"id":"q1",'))
        signal?.addEventListener("abort", () => {
          controller.error(signal.reason)
        })
      },
    })
    return Promise.resolve(
      new Response(body, { headers: { "Content-Type": "application/json" } })
    )
  })
  return calls
}

// Without a DELETE, Trino keeps running a query the caller gave up on
// (minitrino probe: still RUNNING 1 s after the abort).
describe("stopping a query early cancels it on Trino", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => {
    server.resetHandlers()
    vi.restoreAllMocks()
  })

  afterAll(() => server.close())

  it("query() cancels the query when the signal aborts during pagination", async () => {
    const calls = pagedQuery(server, { pages: 20, pageDelay: 20 })
    const controller = new AbortController()
    const client = createClient({ retry: { maxRetries: 0 } })

    const pending = client.query({ sql: "SELECT 1", signal: controller.signal })
    // Abort once Trino has accepted the query and served a page, so a slow
    // test machine cannot abort before there is a query id to cancel.
    while (calls.get < 2) {
      // eslint-disable-next-line no-await-in-loop
      await wait(5)
    }
    controller.abort("user cancelled")

    await expect(pending).rejects.toThrow(TrinoCancellationError)
    expect(calls.deletedNextUris).toHaveLength(1)
    expect(calls.deleted).toStrictEqual([])
    expect(client.getActiveQueries()).toStrictEqual([])
  })

  it("stream() cancels the query when the signal aborts between rows", async () => {
    const calls = pagedQuery(server, { pages: 5, pageDelay: 0 })
    const controller = new AbortController()
    const client = createClient({ retry: { maxRetries: 0 } })

    const error = await (async () => {
      let count = 0
      for await (const _row of await client.stream({
        sql: "SELECT 1",
        signal: controller.signal,
      })) {
        count += 1
        if (count === 2) {
          controller.abort("user cancelled")
        }
      }
    })().catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(TrinoCancellationError)
    expect(calls.deletedNextUris).toStrictEqual(["/v1/statement/q1/3"])
    expect(calls.deleted).toStrictEqual([])
  })

  it("stream() cancels the query when the caller stops iterating early", async () => {
    const calls = pagedQuery(server, { pages: 5, pageDelay: 0 })
    const client = createClient({ retry: { maxRetries: 0 } })

    // What `break` in a for-await loop does: read one row, then return().
    const rows = await client.stream({ sql: "SELECT 1" })
    await expect(rows.next()).resolves.toStrictEqual({
      done: false,
      value: ["page1"],
    })
    await rows.return(undefined)

    expect(calls.deletedNextUris).toStrictEqual(["/v1/statement/q1/2"])
    expect(calls.deleted).toStrictEqual([])
  })

  it("stream() does not cancel a query it read to the end", async () => {
    const calls = pagedQuery(server, { pages: 3, pageDelay: 0 })
    const client = createClient()

    const rows: unknown[] = []
    for await (const row of await client.stream({ sql: "SELECT 1" })) {
      rows.push(row)
    }

    expect(rows).toHaveLength(3)
    expect(calls.deleted).toStrictEqual([])
    expect(calls.deletedNextUris).toStrictEqual([])
  })

  it("an abort while a page body is read throws TrinoCancellationError and cancels", async () => {
    const calls = stubSlowBodyFetch()
    const controller = new AbortController()
    const client = createClient({ retry: { maxRetries: 0 } })

    const pending = client.query({ sql: "SELECT 1", signal: controller.signal })
    // Abort once the page request has started and its body stalls.
    while (calls.pageRequests < 1) {
      // eslint-disable-next-line no-await-in-loop
      await wait(5)
    }
    await wait(20)
    controller.abort("user cancelled")

    await expect(pending).rejects.toThrow(TrinoCancellationError)
    expect(calls.deleted).toStrictEqual(["/v1/statement/q1/1"])
  })

  it("a deadline that passes while a page body is read throws TrinoTimeoutError and cancels", async () => {
    const calls = stubSlowBodyFetch()
    const client = createClient({ timeout: 100, retry: { maxRetries: 0 } })

    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoTimeoutError
    )
    expect(calls.deleted).toStrictEqual(["/v1/statement/q1/1"])
  })

  it("query() does not cancel a query that finished", async () => {
    const calls = pagedQuery(server, { pages: 3, pageDelay: 0 })
    const client = createClient()

    await client.query({ sql: "SELECT 1" })
    await wait(10)

    expect(calls.deleted).toStrictEqual([])
    expect(calls.deletedNextUris).toStrictEqual([])
  })

  it("an abort before the query was accepted sends no DELETE", async () => {
    const calls = pagedQuery(server, { pages: 3, pageDelay: 0 })
    const controller = new AbortController()
    controller.abort("already cancelled")
    const client = createClient()

    await expect(
      client.query({ sql: "SELECT 1", signal: controller.signal })
    ).rejects.toThrow(TrinoCancellationError)
    expect(calls.post).toBe(0)
    expect(calls.deleted).toStrictEqual([])
  })
})
