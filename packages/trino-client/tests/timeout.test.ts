import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { TrinoCancellationError, TrinoTimeoutError } from "../src"
import type { QueryResult } from "../src"
import { baseStats, createClient, mockUrl, State } from "./helpers"

const server = setupServer()

function wait(ms: number): Promise<void> {
  // eslint-disable-next-line promise/avoid-new
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/** Registers a query whose result spans `pages` pages, each served after `pageDelay` ms. */
function pagedQuery({
  pages,
  pageDelay,
  postDelay = 0,
}: {
  pages: number
  pageDelay: number
  postDelay?: number
}) {
  const calls = { post: 0, get: 0, deleted: [] as string[] }
  server.use(
    http.post(`${mockUrl}/v1/statement`, async () => {
      calls.post += 1
      await wait(postDelay)
      return HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/1`,
        stats: baseStats,
        warnings: [],
      } satisfies QueryResult)
    }),
    http.get(`${mockUrl}/v1/statement/q1/:page`, async ({ params }) => {
      calls.get += 1
      await wait(pageDelay)
      const page = Number(params["page"])
      return HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        ...(page < pages
          ? { nextUri: `${mockUrl}/v1/statement/q1/${page + 1}` }
          : {}),
        data: [[`page${page}`]],
        stats: {
          ...baseStats,
          state: page < pages ? State.RUNNING : State.FINISHED,
        },
        warnings: [],
      } satisfies QueryResult)
    }),
    http.delete(`${mockUrl}/v1/query/:queryId`, ({ params }) => {
      calls.deleted.push(params["queryId"] as string)
      return new HttpResponse(null, { status: 204 })
    })
  )
  return calls
}

describe("timeout", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  it("query() fails once the whole query exceeds the timeout, although every request is fast", async () => {
    // 20 pages of 30 ms each: every request is far below the timeout, the query is not.
    const calls = pagedQuery({ pages: 20, pageDelay: 30 })
    const client = createClient({ timeout: 150, retry: { maxRetries: 0 } })

    const error = await client
      .query({ sql: "SELECT 1" })
      .catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(TrinoTimeoutError)
    expect((error as TrinoTimeoutError).queryId).toBe("q1")
    expect((error as TrinoTimeoutError).message).toBe(
      "Query exceeded the timeout of 150 ms"
    )
    expect(calls.get).toBeLessThan(20)
  })

  it("query() cancels the query on Trino when it times out", async () => {
    const calls = pagedQuery({ pages: 20, pageDelay: 30 })
    const client = createClient({ timeout: 150, retry: { maxRetries: 0 } })

    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoTimeoutError
    )
    expect(calls.deleted).toStrictEqual(["q1"])
    expect(client.getActiveQueries()).toStrictEqual([])
  })

  it("query() returns all rows when the query finishes within the timeout", async () => {
    const calls = pagedQuery({ pages: 3, pageDelay: 5 })
    const client = createClient({ timeout: 2000 })

    await expect(client.query({ sql: "SELECT 1" })).resolves.toStrictEqual([
      ["page1"],
      ["page2"],
      ["page3"],
    ])
    expect(calls.deleted).toStrictEqual([])
  })

  it("a slow initial request throws TrinoTimeoutError and is not retried", async () => {
    const calls = pagedQuery({ pages: 1, pageDelay: 0, postDelay: 300 })
    const client = createClient({
      timeout: 50,
      retry: { maxRetries: 3, initialDelay: 0 },
    })

    const error = await client
      .query({ sql: "SELECT 1" })
      .catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(TrinoTimeoutError)
    expect((error as TrinoTimeoutError).queryId).toBeUndefined()
    expect(calls.post).toBe(1)
  })

  it("a slow page request throws TrinoTimeoutError and is not retried", async () => {
    const calls = pagedQuery({ pages: 2, pageDelay: 300 })
    const client = createClient({
      timeout: 100,
      retry: { maxRetries: 3, initialDelay: 0 },
    })

    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoTimeoutError
    )
    expect(calls.get).toBe(1)
    expect(calls.deleted).toStrictEqual(["q1"])
  })

  it("stream() counts the time the caller spends between rows", async () => {
    // Pages are instant; the consumer is slow.
    const calls = pagedQuery({ pages: 5, pageDelay: 0 })
    const client = createClient({ timeout: 150, retry: { maxRetries: 0 } })

    const rows: unknown[] = []
    const error = await (async () => {
      for await (const row of await client.stream({ sql: "SELECT 1" })) {
        rows.push(row)
        // eslint-disable-next-line no-await-in-loop
        await wait(60)
      }
    })().catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(TrinoTimeoutError)
    expect((error as TrinoTimeoutError).queryId).toBe("q1")
    expect(rows.length).toBeLessThan(5)
    expect(calls.deleted).toStrictEqual(["q1"])
  })

  it("an aborted signal still throws TrinoCancellationError when a timeout is set", async () => {
    pagedQuery({ pages: 20, pageDelay: 30 })
    const controller = new AbortController()
    const client = createClient({ timeout: 5000, retry: { maxRetries: 0 } })

    setTimeout(() => {
      controller.abort("user cancelled")
    }, 60)

    await expect(
      client.query({ sql: "SELECT 1", signal: controller.signal })
    ).rejects.toThrow(TrinoCancellationError)
  })
})
