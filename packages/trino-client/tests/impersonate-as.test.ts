import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import { TrinoClientError } from "../src"
import { createClient, mockUrl, singlePageHandlers } from "./helpers"

const server = setupServer(...singlePageHandlers())
describe("impersonateAs validation", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))

  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  const invalid: [string, string][] = [
    ["a non-Latin-1 character", "\u20AC-user"],
    ["a CJK name", "\u5F20\u4E09"],
    ["only spaces", "   "],
    ["only a tab", "\t"],
    ["a line break", "alice\r\nX-Evil: 1"],
    ["a NUL character", "al\u0000ice"],
  ]

  it.each(invalid)(
    "query() rejects %s before the request with a 400 and no retry",
    async (_label, impersonateAs) => {
      let requests = 0
      server.use(
        http.post(`${mockUrl}/v1/statement`, () => {
          requests += 1
          return HttpResponse.json({})
        })
      )
      const client = createClient({ retry: { initialDelay: 0 } })

      const failure = await client
        .query({ sql: "SELECT 1", impersonateAs })
        .catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(TrinoClientError)
      expect(failure).toMatchObject({ statusCode: 400 })
      expect(requests).toBe(0)
    }
  )

  it("stream() rejects an invalid impersonateAs before the request", async () => {
    const client = createClient({ retry: { initialDelay: 0 } })

    const failure = await client
      .stream({ sql: "SELECT 1", impersonateAs: "\u20AC" })
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(TrinoClientError)
    expect(failure).toMatchObject({ statusCode: 400 })
  })

  it("still sends a Latin-1 name such as an accented one", async () => {
    let received: string | null = null
    server.use(
      http.post(`${mockUrl}/v1/statement`, ({ request }) => {
        received = request.headers.get("x-trino-user")
        return HttpResponse.json({
          id: "q1",
          infoUri: `${mockUrl}/ui/query.html?q1`,
          stats: {},
        })
      })
    )
    const client = createClient()

    await client.query({ sql: "SELECT 1", impersonateAs: "Jos\u00E9" })

    expect(received).not.toBeNull()
  })
})
