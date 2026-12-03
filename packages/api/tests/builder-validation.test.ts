import { createRequire } from "node:module"

import { describe, expect, it } from "vitest"
import { z } from "zod"

import { BadUserInputError } from "../src/bad-user-input-error"
import { builder } from "../src/builder"

// One field whose argument the validation plugin checks.
builder.queryType({
  fields: (t) => ({
    echo: t.string({
      args: {
        name: t.arg.string({
          required: true,
          validate: z.string().min(3, "name needs at least 3 characters"),
        }),
      },
      resolve: (_root, args) => args.name,
    }),
  }),
})
const schema = builder.toSchema()

// Under vitest, Pothos loads the CommonJS build of graphql. Execute with that
// build too, or graphql rejects the schema as coming "from another realm".
const { execute, parse } = createRequire(import.meta.url)(
  "graphql"
) as typeof import("graphql")

describe("builder argument validation", () => {
  it("rejects invalid arguments with a BAD_USER_INPUT error", async () => {
    const result = await execute({
      schema,
      document: parse('{ echo(name: "ab") }'),
      contextValue: {},
    })

    const error = result.errors?.[0]
    expect(error?.message).toBe("name needs at least 3 characters")
    expect(error?.extensions).toStrictEqual({
      code: "BAD_USER_INPUT",
      http: { status: 400 },
    })
    // GraphQL wraps it; the original is the unmasked BadUserInputError.
    expect(error?.originalError).toBeInstanceOf(BadUserInputError)
  })
})
