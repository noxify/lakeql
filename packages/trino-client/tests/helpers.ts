import { http, HttpResponse } from "msw/http"
import type { SetupServer } from "msw/node"

import type { QueryResult, Stats, TrinoClientProps } from "../src"
import { State, TrinoClient } from "../src"

export { http, HttpResponse } from "msw/http"

export { type QueryResult, type Stats, type TrinoClientProps } from "../src"

export { State } from "../src"
export const mockUrl = "http://trino-client.company.tld:8080"

export const baseStats: Stats = {
  completedSplits: 19,
  cpuTimeMillis: 16,
  elapsedTimeMillis: 111,
  nodes: 1,
  peakMemoryBytes: 0,
  physicalInputBytes: 0,
  processedBytes: 0,
  processedRows: 0,
  progressPercentage: 100,
  queued: false,
  queuedSplits: 0,
  queuedTimeMillis: 1,
  runningPercentage: 0,
  runningSplits: 0,
  scheduled: true,
  spilledBytes: 0,
  state: State.PLANNING,
  totalSplits: 19,
  wallTimeMillis: 104,
}

export function createClient(
  overrides: Partial<TrinoClientProps> = {}
): TrinoClient {
  return new TrinoClient({
    auth: { password: "vitest", type: "basic", username: "vitest" },
    catalog: "vitest",
    host: "http://trino-client.company.tld",
    port: 8080,
    ...overrides,
  })
}

/**
 * Creates a single-page response handler that returns data on the first stage fetch.
 */
export function singlePageHandlers(data: unknown[][] = [["row1"], ["row2"]]) {
  return [
    http.post(`${mockUrl}/v1/statement`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/1`,
        stats: baseStats,
        warnings: [],
      } satisfies QueryResult)
    ),
    http.get(`${mockUrl}/v1/statement/q1/1`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        columns: [
          {
            name: "col1",
            type: "varchar",
            typeSignature: { rawType: "varchar", arguments: [] },
          },
        ],
        data,
        stats: { ...baseStats, state: State.FINISHED },
        warnings: [],
      } satisfies QueryResult)
    ),
  ]
}

/**
 * Creates a multi-page response handler that returns data across 3 pages.
 */
export function multiPageHandlers() {
  return [
    http.post(`${mockUrl}/v1/statement`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/1`,
        stats: baseStats,
        warnings: [],
      } satisfies QueryResult)
    ),
    http.get(`${mockUrl}/v1/statement/q1/1`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/2`,
        columns: [
          {
            name: "col1",
            type: "varchar",
            typeSignature: { rawType: "varchar", arguments: [] },
          },
        ],
        data: [["page1_row1"], ["page1_row2"]],
        stats: { ...baseStats, state: State.RUNNING },
        warnings: [],
      } satisfies QueryResult)
    ),
    http.get(`${mockUrl}/v1/statement/q1/2`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/3`,
        columns: [
          {
            name: "col1",
            type: "varchar",
            typeSignature: { rawType: "varchar", arguments: [] },
          },
        ],
        data: [["page2_row1"], ["page2_row2"]],
        stats: { ...baseStats, state: State.RUNNING },
        warnings: [],
      } satisfies QueryResult)
    ),
    http.get(`${mockUrl}/v1/statement/q1/3`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        columns: [
          {
            name: "col1",
            type: "varchar",
            typeSignature: { rawType: "varchar", arguments: [] },
          },
        ],
        data: [["page3_row1"], ["page3_row2"]],
        stats: { ...baseStats, state: State.FINISHED },
        warnings: [],
      } satisfies QueryResult)
    ),
  ]
}

/**
 * Creates handlers where the initial statement already contains data and also has a nextUri.
 */
export function statementWithDataHandlers() {
  return [
    http.post(`${mockUrl}/v1/statement`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        nextUri: `${mockUrl}/v1/statement/q1/1`,
        data: [["stmt_row1"], ["stmt_row2"]],
        stats: { ...baseStats, state: State.RUNNING },
        warnings: [],
      } satisfies QueryResult)
    ),
    http.get(`${mockUrl}/v1/statement/q1/1`, () =>
      HttpResponse.json({
        id: "q1",
        infoUri: `${mockUrl}/ui/query.html?q1`,
        columns: [
          {
            name: "col1",
            type: "varchar",
            typeSignature: { rawType: "varchar", arguments: [] },
          },
        ],
        data: [["next_row1"], ["next_row2"]],
        stats: { ...baseStats, state: State.FINISHED },
        warnings: [],
      } satisfies QueryResult)
    ),
  ]
}

export function wait(ms: number): Promise<void> {
  // eslint-disable-next-line promise/avoid-new
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

/**
 * Registers a query `q1` on `server` whose result spans `pages` pages, each
 * served after `pageDelay` ms, and records the requests it receives.
 *
 * `deleted` holds the query ids cancelled via `DELETE /v1/query/{id}`,
 * `deletedNextUris` the paths cancelled via `DELETE` on a `nextUri`.
 * `queryDeleteStatus` sets the status `DELETE /v1/query/{id}` answers with;
 * Trino answers 403 when the query runs as an impersonated user.
 */
export function pagedQuery(
  server: SetupServer,
  {
    pages,
    pageDelay,
    postDelay = 0,
    queryDeleteStatus = 204,
  }: {
    pages: number
    pageDelay: number
    postDelay?: number
    queryDeleteStatus?: number
  }
) {
  const calls = {
    post: 0,
    get: 0,
    deleted: [] as string[],
    deletedNextUris: [] as string[],
  }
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
    http.delete(`${mockUrl}/v1/statement/q1/:page`, ({ request }) => {
      calls.deletedNextUris.push(new URL(request.url).pathname)
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete(`${mockUrl}/v1/query/:queryId`, ({ params }) => {
      calls.deleted.push(params["queryId"] as string)
      return new HttpResponse(null, { status: queryDeleteStatus })
    })
  )
  return calls
}
