import { GraphQLError } from "graphql"
import { createSchema, createYoga } from "graphql-yoga"
import { describe, expect, it } from "vitest"

import {
  CLIENT_REQUEST_ID_MAX_LENGTH,
  createRequestIdPlugin,
  REQUEST_ID_HEADER,
  requestIdsOf,
  sanitizeClientRequestId,
} from "../src/request-id"

describe(sanitizeClientRequestId, () => {
  it("keeps a usual id unchanged", () => {
    expect(sanitizeClientRequestId("gw-1234.abc:9/x@y_z")).toBe(
      "gw-1234.abc:9/x@y_z"
    )
  })

  it("drops unsafe characters such as line breaks and markup", () => {
    expect(sanitizeClientRequestId("abc\nDEF <script>")).toBe("abcDEFscript")
  })

  it("cuts long values", () => {
    expect(sanitizeClientRequestId("a".repeat(500))).toHaveLength(
      CLIENT_REQUEST_ID_MAX_LENGTH
    )
  })

  it("returns undefined for a missing or unusable value", () => {
    expect(sanitizeClientRequestId(null)).toBeUndefined()
    expect(sanitizeClientRequestId(" \n<> ")).toBeUndefined()
  })
})

const schema = createSchema<{ request: Request }>({
  typeDefs: /* GraphQL */ `
    type Query {
      ids: String
      denied: Boolean
    }
  `,
  resolvers: {
    Query: {
      // Echoes what the plugin recorded for this request.
      ids: (_root, _args, context) =>
        JSON.stringify(requestIdsOf(context.request)),
      denied: () => {
        throw new GraphQLError("Not authenticated", {
          extensions: {
            code: "UNAUTHENTICATED",
            http: { status: 401, headers: { "WWW-Authenticate": "Bearer" } },
          },
        })
      },
    },
  },
})

let counter = 0
function yoga(batching = false) {
  return createYoga({
    schema,
    batching,
    maskedErrors: false,
    logging: false,
    requestId: false,
    plugins: [
      createRequestIdPlugin({
        generateRequestId: () => `req-${(counter += 1)}`,
      }),
    ],
  })
}

async function post(
  body: unknown,
  headers: Record<string, string> = {},
  batching = false
) {
  const response = await yoga(batching).fetch("http://localhost/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
  return { response, json: (await response.json()) as unknown }
}

interface ErrorsBody {
  data?: Record<string, unknown> | null
  errors?: { message: string; extensions?: Record<string, unknown> }[]
}

describe(createRequestIdPlugin, () => {
  it("adds the same id to the header and to every error", async () => {
    const { response, json } = await post({ query: "{ denied }" })
    const body = json as ErrorsBody
    const header = response.headers.get(REQUEST_ID_HEADER)

    expect(header).toMatch(/^req-\d+$/u)
    expect(body.errors?.[0]?.extensions?.requestId).toBe(header)
  })

  it("keeps the HTTP status, the challenge header and the code of the error", async () => {
    const { response, json } = await post({ query: "{ denied }" })
    const body = json as ErrorsBody

    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toBe("Bearer")
    expect(body.errors?.[0]?.extensions).toMatchObject({
      code: "UNAUTHENTICATED",
    })
    // Yoga still strips the internal `http` extension from the body.
    expect(body.errors?.[0]?.extensions).not.toHaveProperty("http")
  })

  it("adds the id to validation errors, which never reach execution", async () => {
    const { response, json } = await post({ query: "{ unknownField }" })
    const body = json as ErrorsBody

    expect(body.errors?.[0]?.extensions).toMatchObject({
      code: "GRAPHQL_VALIDATION_FAILED",
      requestId: response.headers.get(REQUEST_ID_HEADER),
    })
  })

  it("sets the header on a successful response without touching the data", async () => {
    const { response, json } = await post({ query: "{ ids }" })
    const body = json as ErrorsBody
    const ids = JSON.parse(body.data?.ids as string) as { requestId: string }

    expect(body.errors).toBeUndefined()
    expect(ids.requestId).toBe(response.headers.get(REQUEST_ID_HEADER))
  })

  it("never uses the caller's x-request-id, but records it sanitized", async () => {
    const { response, json } = await post(
      { query: "{ ids }" },
      { [REQUEST_ID_HEADER]: "gateway-42<x>" }
    )
    const body = json as ErrorsBody
    const ids = JSON.parse(body.data?.ids as string) as {
      requestId: string
      clientRequestId?: string
    }

    expect(response.headers.get(REQUEST_ID_HEADER)).not.toContain("gateway")
    expect(ids.clientRequestId).toBe("gateway-42x")
  })

  it("adds the id to the errors of every result in a batch", async () => {
    const { response, json } = await post(
      [{ query: "{ denied }" }, { query: "{ unknownField }" }],
      {},
      true
    )
    const results = json as ErrorsBody[]
    const header = response.headers.get(REQUEST_ID_HEADER)

    expect(results).toHaveLength(2)
    expect(
      results.map((r) => r.errors?.[0]?.extensions?.requestId)
    ).toStrictEqual([header, header])
  })
})
