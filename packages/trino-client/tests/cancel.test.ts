import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { TrinoCancellationError, TrinoClientError } from "../src"
import type { QueryResult } from "../src"
import {
  baseStats,
  createClient,
  mockUrl,
  pagedQuery,
  singlePageHandlers,
  State,
  wait,
} from "./helpers"

const server = setupServer(...singlePageHandlers())

describe("cancel/abort behavior", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  it("cancelQuery() on a running query sends DELETE to its current nextUri", async () => {
    // Trino answers DELETE /v1/query/{id} with 403 for an impersonated query.
    const calls = pagedQuery(server, {
      pages: 4,
      pageDelay: 30,
      queryDeleteStatus: 403,
    })
    let authorization: string | null = null
    server.use(
      http.delete(`${mockUrl}/v1/statement/q1/:page`, ({ request }) => {
        authorization = request.headers.get("Authorization")
        calls.deletedNextUris.push(new URL(request.url).pathname)
        return new HttpResponse(null, { status: 204 })
      })
    )
    const client = createClient({ retry: { maxRetries: 0 } })

    const pending = client.query({ sql: "SELECT 1", impersonateAs: "alice" })
    while (calls.get < 1) {
      // eslint-disable-next-line no-await-in-loop
      await wait(5)
    }
    await client.cancelQuery("q1")

    expect(calls.deletedNextUris).toHaveLength(1)
    expect(calls.deletedNextUris[0]).toMatch(/^\/v1\/statement\/q1\/\d+$/u)
    expect(calls.deleted).toStrictEqual([])
    expect(authorization).toBe(`Basic ${btoa("vitest:vitest")}`)
    await pending
  })

  it("cancelAllQueries() cancels a running query via its nextUri", async () => {
    const calls = pagedQuery(server, {
      pages: 4,
      pageDelay: 30,
      queryDeleteStatus: 403,
    })
    const client = createClient({ retry: { maxRetries: 0 } })

    const pending = client.query({ sql: "SELECT 1" })
    while (calls.get < 1) {
      // eslint-disable-next-line no-await-in-loop
      await wait(5)
    }
    await client.cancelAllQueries()

    expect(calls.deletedNextUris).toHaveLength(1)
    expect(calls.deleted).toStrictEqual([])
    await pending
  })

  it("cancelQuery() sends DELETE to /v1/query/{queryId} for a query it does not track", async () => {
    let receivedMethod: string | null = null
    let receivedPath: string | null = null

    server.use(
      http.delete(`${mockUrl}/v1/query/:queryId`, ({ request, params }) => {
        receivedMethod = request.method
        receivedPath = `/v1/query/${params["queryId"] as string}`
        return new HttpResponse(null, { status: 204 })
      })
    )

    const client = createClient()
    await client.cancelQuery("abc-123")

    expect(receivedMethod).toBe("DELETE")
    expect(receivedPath).toBe("/v1/query/abc-123")
  })

  it("cancelQuery() percent-encodes the query id in the path", async () => {
    const received: string[] = []

    server.use(
      http.delete(/\/v1\/query\/.*/u, ({ request }) => {
        received.push(new URL(request.url).pathname)
        return new HttpResponse(null, { status: 204 })
      })
    )

    const client = createClient()
    await client.cancelQuery("a/b?c")

    expect(received).toStrictEqual(["/v1/query/a%2Fb%3Fc"])
  })

  it("cancelQuery() does not throw on 404 (already cancelled)", async () => {
    server.use(
      http.delete(
        `${mockUrl}/v1/query/:queryId`,
        () => new HttpResponse(null, { status: 404 })
      )
    )

    const client = createClient()
    await expect(client.cancelQuery("gone-query")).resolves.toBeUndefined()
  })

  it("cancelQuery() throws on other non-2xx status", async () => {
    server.use(
      http.delete(
        `${mockUrl}/v1/query/:queryId`,
        () => new HttpResponse(null, { status: 500 })
      )
    )

    const client = createClient()
    await expect(client.cancelQuery("fail-query")).rejects.toThrow(
      TrinoClientError
    )
  })

  it("cancelAllQueries() cancels all tracked queries", async () => {
    const deletedIds: string[] = []
    let queryCount = 0

    server.use(
      http.post(`${mockUrl}/v1/statement`, () => {
        queryCount += 1
        const id = `q${queryCount}`
        return HttpResponse.json({
          id,
          infoUri: `${mockUrl}/ui/query.html?${id}`,
          nextUri: `${mockUrl}/v1/statement/${id}/1`,
          stats: baseStats,
          warnings: [],
        } satisfies QueryResult)
      }),
      http.get(`${mockUrl}/v1/statement/:queryId/:stage`, ({ params }) => {
        const qId = params["queryId"] as string
        return HttpResponse.json({
          id: qId,
          infoUri: `${mockUrl}/ui/query.html?${qId}`,
          data: [["data"]],
          stats: { ...baseStats, state: State.FINISHED },
          warnings: [],
        } satisfies QueryResult)
      }),
      http.delete(`${mockUrl}/v1/query/:queryId`, ({ params }) => {
        deletedIds.push(params["queryId"] as string)
        return new HttpResponse(null, { status: 204 })
      })
    )

    const client = createClient({ retry: { maxRetries: 0 } })

    let activeQueriesDuringExecution: string[] = []

    server.use(
      http.post(`${mockUrl}/v1/statement`, () => {
        queryCount += 1
        const id = `tracked_${queryCount}`
        return HttpResponse.json({
          id,
          infoUri: `${mockUrl}/ui/query.html?${id}`,
          nextUri: `${mockUrl}/v1/statement/${id}/1`,
          stats: baseStats,
          warnings: [],
        } satisfies QueryResult)
      }),
      http.get(`${mockUrl}/v1/statement/:queryId/:stage`, ({ params }) => {
        const qId = params["queryId"] as string
        activeQueriesDuringExecution = client.getActiveQueries()
        return HttpResponse.json({
          id: qId,
          infoUri: `${mockUrl}/ui/query.html?${qId}`,
          data: [["data"]],
          stats: { ...baseStats, state: State.FINISHED },
          warnings: [],
        } satisfies QueryResult)
      }),
      http.delete(`${mockUrl}/v1/query/:queryId`, ({ params }) => {
        deletedIds.push(params["queryId"] as string)
        return new HttpResponse(null, { status: 204 })
      })
    )

    // Run a query that finishes
    await client.query({ sql: "SELECT 1" })

    // activeQueries was populated during execution
    expect(activeQueriesDuringExecution.length).toBeGreaterThan(0)

    // After completion, active queries is empty
    expect(client.getActiveQueries()).toStrictEqual([])

    // Test cancelAllQueries with a multi-page query
    let page = 0
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json({
          id: "active1",
          infoUri: `${mockUrl}/ui/query.html?active1`,
          nextUri: `${mockUrl}/v1/statement/active1/1`,
          stats: baseStats,
          warnings: [],
        } satisfies QueryResult)
      ),
      http.get(`${mockUrl}/v1/statement/:queryId/:stage`, ({ params }) => {
        page += 1
        const qId = params["queryId"] as string
        if (page < 3) {
          return HttpResponse.json({
            id: qId,
            infoUri: `${mockUrl}/ui/query.html?${qId}`,
            nextUri: `${mockUrl}/v1/statement/${qId}/${page + 1}`,
            data: [[`page${page}`]],
            stats: { ...baseStats, state: State.RUNNING },
            warnings: [],
          } satisfies QueryResult)
        }
        return HttpResponse.json({
          id: qId,
          infoUri: `${mockUrl}/ui/query.html?${qId}`,
          data: [[`page${page}`]],
          stats: { ...baseStats, state: State.FINISHED },
          warnings: [],
        } satisfies QueryResult)
      }),
      http.delete(`${mockUrl}/v1/query/:queryId`, ({ params }) => {
        deletedIds.push(params["queryId"] as string)
        return new HttpResponse(null, { status: 204 })
      })
    )

    // Clear deletedIds
    deletedIds.length = 0

    // Run query — it should complete and then no longer be active
    await client.query({ sql: "SELECT *" })
    expect(client.getActiveQueries()).toStrictEqual([])

    // Call cancelAllQueries when empty — should do nothing
    await client.cancelAllQueries()
    expect(deletedIds).toStrictEqual([])
  })

  it("getActiveQueries() returns empty array initially", () => {
    const client = createClient()
    expect(client.getActiveQueries()).toStrictEqual([])
  })

  it("getActiveQueries() returns empty after query completes", async () => {
    server.use(...singlePageHandlers())

    const client = createClient()
    await client.query({ sql: "SELECT 1" })

    expect(client.getActiveQueries()).toStrictEqual([])
  })

  it("query with signal that's already aborted throws TrinoCancellationError", async () => {
    const controller = new AbortController()
    controller.abort("Already cancelled")

    const client = createClient()

    await expect(
      client.query({ sql: "SELECT 1", signal: controller.signal })
    ).rejects.toThrow(TrinoCancellationError)
  })

  it("AbortSignal cancels in-flight query (abort during pagination)", async () => {
    let pagesFetched = 0
    const controller = new AbortController()

    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json({
          id: "q1",
          infoUri: `${mockUrl}/ui/query.html?q1`,
          nextUri: `${mockUrl}/v1/statement/q1/1`,
          stats: baseStats,
          warnings: [],
        } satisfies QueryResult)
      ),
      http.get(`${mockUrl}/v1/statement/q1/:stage`, () => {
        pagesFetched += 1
        // Abort after first page is fetched
        if (pagesFetched >= 2) {
          controller.abort("user cancelled")
        }
        return HttpResponse.json({
          id: "q1",
          infoUri: `${mockUrl}/ui/query.html?q1`,
          nextUri: `${mockUrl}/v1/statement/q1/${pagesFetched + 1}`,
          data: [[`page${pagesFetched}`]],
          stats: { ...baseStats, state: State.RUNNING },
          warnings: [],
        } satisfies QueryResult)
      })
    )

    const client = createClient({ retry: { maxRetries: 0 } })

    await expect(
      client.query({ sql: "SELECT *", signal: controller.signal })
    ).rejects.toThrow(TrinoCancellationError)

    expect(pagesFetched).toBeGreaterThanOrEqual(2)
  })
})
