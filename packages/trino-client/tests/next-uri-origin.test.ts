import { http, HttpResponse } from "msw/http"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"

import type { QueryResult } from "../src"
import { TrinoClientError } from "../src"
import { baseStats, createClient, mockUrl, State } from "./helpers"

const server = setupServer()
const internalUrl = "http://trino-internal.company.tld:8080"

function statementResponse(nextUri: string): QueryResult {
  return {
    id: "q1",
    infoUri: `${mockUrl}/ui/query.html?q1`,
    nextUri,
    stats: baseStats,
    warnings: [],
  }
}

const finalPage: QueryResult = {
  id: "q1",
  infoUri: `${mockUrl}/ui/query.html?q1`,
  columns: [
    {
      name: "col1",
      type: "varchar",
      typeSignature: { rawType: "varchar", arguments: [] },
    },
  ],
  data: [["ok"]],
  stats: { ...baseStats, state: State.FINISHED },
  warnings: [],
}

describe("nextUri origin check", () => {
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }))
  afterEach(() => server.resetHandlers())

  afterAll(() => server.close())

  it("rejects a nextUri on another origin without sending the credential", async () => {
    let foreignRequests = 0
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${internalUrl}/v1/statement/q1/1`))
      ),
      http.get(`${internalUrl}/v1/statement/q1/1`, () => {
        foreignRequests += 1
        return HttpResponse.json(finalPage)
      })
    )
    const client = createClient()
    const error = await client
      .query({ sql: "SELECT 1" })
      .catch((error_) => error_)
    expect(error).toBeInstanceOf(TrinoClientError)
    expect((error as Error).message).toContain("allowNextUriOrigins")
    expect((error as Error).message).toContain(internalUrl)
    expect(foreignRequests).toBe(0)
  })

  it("rejects a nextUri on another origin in stream()", async () => {
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${internalUrl}/v1/statement/q1/1`))
      )
    )
    const client = createClient()
    const rows = await client.stream({ sql: "SELECT 1" })
    await expect(rows.next()).rejects.toThrow(/allowNextUriOrigins/u)
  })

  it("rejects a nextUri that is not an absolute URL", async () => {
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse("/v1/statement/q1/1"))
      )
    )
    const client = createClient()
    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      TrinoClientError
    )
  })

  it("follows a nextUri on the configured origin", async () => {
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${mockUrl}/v1/statement/q1/1`))
      ),
      http.get(`${mockUrl}/v1/statement/q1/1`, () =>
        HttpResponse.json(finalPage)
      )
    )
    const client = createClient()
    await expect(client.query({ sql: "SELECT 1" })).resolves.toStrictEqual([
      ["ok"],
    ])
  })

  it("follows a nextUri on an origin listed in allowNextUriOrigins", async () => {
    let auth: string | null = null
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${internalUrl}/v1/statement/q1/1`))
      ),
      http.get(`${internalUrl}/v1/statement/q1/1`, ({ request }) => {
        auth = request.headers.get("authorization")
        return HttpResponse.json(finalPage)
      })
    )
    const client = createClient({ allowNextUriOrigins: [internalUrl] })
    await expect(client.query({ sql: "SELECT 1" })).resolves.toStrictEqual([
      ["ok"],
    ])
    expect(auth).toMatch(/^Basic /u)
  })

  it("normalizes listed origins and ignores paths", async () => {
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${internalUrl}/v1/statement/q1/1`))
      ),
      http.get(`${internalUrl}/v1/statement/q1/1`, () =>
        HttpResponse.json(finalPage)
      )
    )
    const client = createClient({
      allowNextUriOrigins: ["HTTP://Trino-Internal.company.tld:8080/ignored"],
    })
    await expect(client.query({ sql: "SELECT 1" })).resolves.toStrictEqual([
      ["ok"],
    ])
  })

  it("does not accept a different port or scheme for a listed host", async () => {
    server.use(
      http.post(`${mockUrl}/v1/statement`, () =>
        HttpResponse.json(statementResponse(`${internalUrl}/v1/statement/q1/1`))
      )
    )
    const client = createClient({
      allowNextUriOrigins: [
        "http://trino-internal.company.tld:9090",
        "https://trino-internal.company.tld:8080",
      ],
    })
    await expect(client.query({ sql: "SELECT 1" })).rejects.toThrow(
      /allowNextUriOrigins/u
    )
  })

  it("rejects an allowNextUriOrigins entry that is not an origin", () => {
    expect(() => createClient({ allowNextUriOrigins: ["not a url"] })).toThrow(
      TrinoClientError
    )
    expect(() =>
      createClient({ allowNextUriOrigins: ["ftp://host.tld"] })
    ).toThrow(/allowNextUriOrigins/u)
  })
})
