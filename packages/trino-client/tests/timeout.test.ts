import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { TrinoCancellationError, TrinoTimeoutError } from "../src"
import { createClient, pagedQuery, wait } from "./helpers"

const server = setupServer()

describe("timeout", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  it("query() fails once the whole query exceeds the timeout, although every request is fast", async () => {
    // 20 pages of 30 ms each: every request is far below the timeout, the query is not.
    const calls = pagedQuery(server, { pages: 20, pageDelay: 30 })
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
    // Trino rejects DELETE /v1/query/{id} with 403 when the query runs as an
    // impersonated user; DELETE on the nextUri needs no extra permission.
    const calls = pagedQuery(server, {
      pages: 20,
      pageDelay: 30,
      queryDeleteStatus: 403,
    })
    const client = createClient({ timeout: 150, retry: { maxRetries: 0 } })

    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoTimeoutError
    )
    expect(calls.deletedNextUris).toHaveLength(1)
    expect(calls.deleted).toStrictEqual([])
    expect(client.getActiveQueries()).toStrictEqual([])
  })

  it("query() returns all rows when the query finishes within the timeout", async () => {
    const calls = pagedQuery(server, { pages: 3, pageDelay: 5 })
    const client = createClient({ timeout: 2000 })

    await expect(client.query({ sql: "SELECT 1" })).resolves.toStrictEqual([
      ["page1"],
      ["page2"],
      ["page3"],
    ])
    expect(calls.deleted).toStrictEqual([])
    expect(calls.deletedNextUris).toStrictEqual([])
  })

  it("a slow initial request throws TrinoTimeoutError and is not retried", async () => {
    const calls = pagedQuery(server, { pages: 1, pageDelay: 0, postDelay: 300 })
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
    const calls = pagedQuery(server, { pages: 2, pageDelay: 300 })
    const client = createClient({
      timeout: 100,
      retry: { maxRetries: 3, initialDelay: 0 },
    })

    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoTimeoutError
    )
    expect(calls.get).toBe(1)
    expect(calls.deletedNextUris).toStrictEqual(["/v1/statement/q1/1"])
    expect(calls.deleted).toStrictEqual([])
  })

  it("stream() counts the time the caller spends between rows", async () => {
    // Pages are instant; the consumer is slow.
    const calls = pagedQuery(server, { pages: 5, pageDelay: 0 })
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
    expect(calls.deletedNextUris).toHaveLength(1)
    expect(calls.deleted).toStrictEqual([])
  })

  it("an aborted signal still throws TrinoCancellationError when a timeout is set", async () => {
    pagedQuery(server, { pages: 20, pageDelay: 30 })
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
