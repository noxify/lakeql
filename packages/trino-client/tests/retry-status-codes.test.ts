import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import type { QueryResult } from "../src"
import { TrinoClientError } from "../src"
import { baseStats, createClient, mockUrl, State } from "./helpers"

const server = setupServer()

describe("retry status codes per request", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  it("does NOT retry the initial POST on 500, 502, 504", async () => {
    for (const statusCode of [500, 502, 504]) {
      let attempts = 0
      server.use(
        http.post(`${mockUrl}/v1/statement`, () => {
          attempts += 1
          return new HttpResponse(null, { status: statusCode })
        })
      )
      const client = createClient({
        retry: { maxRetries: 3, initialDelay: 1 },
      })
      // eslint-disable-next-line no-await-in-loop
      await expect(
        client.query({ sql: "INSERT INTO t VALUES (1)" })
      ).rejects.toThrow(TrinoClientError)
      expect(attempts).toBe(1)
      server.resetHandlers()
    }
  })

  it("retries GET nextUri on 500, 502, 503, 504 status codes", async () => {
    for (const statusCode of [500, 502, 503, 504]) {
      let attempts = 0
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
        http.get(`${mockUrl}/v1/statement/q1/1`, () => {
          attempts += 1
          if (attempts < 2) {
            return new HttpResponse(null, { status: statusCode })
          }
          return HttpResponse.json({
            id: "q1",
            infoUri: `${mockUrl}/ui/query.html?q1`,
            stats: { ...baseStats, state: State.FINISHED },
            data: [["ok"]],
            warnings: [],
          } satisfies QueryResult)
        })
      )
      const client = createClient({
        retry: { maxRetries: 3, initialDelay: 1 },
      })
      const promise = client.query({ sql: "SELECT 1" })
      // eslint-disable-next-line no-await-in-loop
      const result = await promise
      expect(attempts).toBe(2)
      expect(result).toStrictEqual([["ok"]])
      server.resetHandlers()
    }
  })
})
