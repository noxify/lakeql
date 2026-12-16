import {
  GraphQLInputObjectType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLSchema,
  execute,
  parse,
  validate,
} from "graphql"
import type { ExecutionResult } from "graphql"
import { afterEach, describe, expect, it, vi } from "vitest"

import { BigIntScalar, UnsignedIntScalar } from "../src/scalars"

const MAX_UINT64 = 18_446_744_073_709_551_615n

const filter = new GraphQLInputObjectType({
  name: "Filter",
  fields: {
    big: { type: BigIntScalar },
    bigs: { type: new GraphQLList(new GraphQLNonNull(BigIntScalar)) },
    unsigned: { type: UnsignedIntScalar },
  },
})

/** Echoes the parsed input back through the scalars. */
const schema = new GraphQLSchema({
  query: new GraphQLObjectType({
    name: "Query",
    fields: {
      value: {
        type: BigIntScalar,
        args: { in: { type: BigIntScalar } },
        resolve: (_source, args: { in?: bigint }) => args.in,
      },
      unsigned: {
        type: UnsignedIntScalar,
        args: { in: { type: UnsignedIntScalar } },
        resolve: (_source, args: { in?: number }) => args.in,
      },
      kinds: {
        type: new GraphQLObjectType({
          name: "Kinds",
          fields: {
            big: { type: BigIntScalar },
            unsigned: { type: UnsignedIntScalar },
          },
        }),
        args: { filter: { type: filter } },
        resolve: (
          _source,
          args: { filter?: { big?: bigint; unsigned?: number } }
        ) => ({
          big: args.filter?.big,
          unsigned: args.filter?.unsigned,
        }),
      },
      constant: {
        type: BigIntScalar,
        args: { text: { type: BigIntScalar } },
        resolve: (_source, args: { text: bigint }) => `${args.text}`,
      },
      raw: {
        type: BigIntScalar,
        args: { kind: { type: UnsignedIntScalar } },
        resolve: (_source, args: { kind: number }) =>
          [2n ** 31n, 2n ** 53n, MAX_UINT64, 2 ** 53 + 2, "9007199254740993"][
            args.kind
          ],
      },
      unsignedRaw: {
        type: UnsignedIntScalar,
        args: { kind: { type: UnsignedIntScalar } },
        resolve: (_source, args: { kind: number }) =>
          [0, 4_294_967_295, 2 ** 53, -1, "42"][args.kind],
      },
    },
  }),
})

async function run(
  source: string,
  variableValues?: Record<string, unknown>
): Promise<ExecutionResult> {
  const document = parse(source)
  const errors = validate(schema, document)
  if (errors.length > 0) {
    return { errors }
  }
  const result = await execute({ schema, document, variableValues })
  // graphql-js returns `data` with a null prototype.
  return result.data ? { ...result, data: { ...result.data } } : result
}

describe("scalars", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("BigInt output", () => {
    it.each([
      [0, "2147483648"],
      [1, "9007199254740992"],
      [2, "18446744073709551615"],
      [4, "9007199254740993"],
    ])(
      "serializes a resolver value (case %i) as the string %s",
      async (kind, text) => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
        const result = await run(`{ raw(kind: ${kind}) }`)

        expect(result.errors).toBeUndefined()
        expect(result.data).toStrictEqual({ raw: text })
        expect(warn).not.toHaveBeenCalled()
      }
    )

    it("rejects a number that is not a safe integer", async () => {
      const result = await run("{ raw(kind: 3) }")

      expect(result.errors?.[0]?.message).toContain("exactly")
    })

    it("reads a string literal and returns it as text", async () => {
      const result = await run('{ constant(text: "1") }')

      expect(result.data).toStrictEqual({ constant: "1" })
    })
  })

  describe("BigInt input", () => {
    it.each(["9223372036854775807", "-9223372036854775808", "0"])(
      "accepts the literal %s",
      async (literal) => {
        const result = await run(`{ value(in: ${literal}) }`)

        expect(result.errors).toBeUndefined()
        expect(result.data).toStrictEqual({ value: literal })
      }
    )

    it("accepts a string literal and a string variable above 2^64", async () => {
      const literal = await run('{ value(in: "18446744073709551615") }')

      expect(literal.data).toStrictEqual({ value: "18446744073709551615" })

      const variable = await run("query($v: BigInt) { value(in: $v) }", {
        v: "18446744073709551615",
      })

      expect(variable.data).toStrictEqual({ value: "18446744073709551615" })
    })

    it("accepts a safe number variable and parses it as a bigint", async () => {
      const result = await run("query($v: BigInt) { value(in: $v) }", {
        v: 2_147_483_648,
      })

      expect(result.data).toStrictEqual({ value: "2147483648" })
    })

    it("parses to a bigint in a filter input", async () => {
      const seen: unknown[] = []
      const probe = new GraphQLSchema({
        query: new GraphQLObjectType({
          name: "Query",
          fields: {
            probe: {
              type: BigIntScalar,
              args: { filter: { type: filter } },
              resolve: (_source, args: { filter?: { bigs?: bigint[] } }) => {
                seen.push(...(args.filter?.bigs ?? []))
                return null
              },
            },
          },
        }),
      })
      const result = await execute({
        schema: probe,
        document: parse(
          '{ probe(filter: { bigs: [1, "9223372036854775808"] }) }'
        ),
      })

      expect(result.errors).toBeUndefined()
      expect(seen).toStrictEqual([1n, 9_223_372_036_854_775_808n])
    })

    it.each([
      ["a number above 2^53", 2 ** 63, "as a string"],
      ["a non-numeric string", "abc", "send an integer"],
      ["a fraction string", "1.5", "send an integer"],
      ["an empty string", "", "send an integer"],
      ["a string with a suffix", "12abc", "send an integer"],
      ["a boolean", true, "not a string"],
    ])("rejects %s as a variable", async (_name, value, hint) => {
      const result = await run("query($v: BigInt) { value(in: $v) }", {
        v: value,
      })

      expect(result.errors?.[0]?.message).toContain(hint)
    })

    it.each(["1.5", "true", "[1]", '"1.5"', '"abc"'])(
      "rejects the literal %s",
      async (literal) => {
        const result = await run(`{ value(in: ${literal}) }`)

        expect(result.errors).toBeDefined()
      }
    )
  })

  describe("UnsignedInt", () => {
    it.each([
      [0, 0],
      [1, 4_294_967_295],
    ])("serializes case %i as the number %i", async (kind, number) => {
      const result = await run(`{ unsignedRaw(kind: ${kind}) }`)

      expect(result.data).toStrictEqual({ unsignedRaw: number })
    })

    it.each([2, 3, 4])(
      "rejects the resolver value of case %i",
      async (kind) => {
        const result = await run(`{ unsignedRaw(kind: ${kind}) }`)

        expect(result.errors).toBeDefined()
      }
    )

    it("accepts the literal 42 and the variable 42", async () => {
      const literal = await run("{ unsigned(in: 42) }")
      const variable = await run(
        "query($v: UnsignedInt) { unsigned(in: $v) }",
        {
          v: 42,
        }
      )

      expect(literal.data).toStrictEqual({ unsigned: 42 })
      expect(variable.data).toStrictEqual({ unsigned: 42 })
    })

    it("accepts 2^53-1 and rejects 2^53", async () => {
      const inside = await run("{ unsigned(in: 9007199254740991) }")
      const outside = await run("{ unsigned(in: 9007199254740992) }")

      expect(inside.data).toStrictEqual({ unsigned: 9_007_199_254_740_991 })
      expect(outside.errors).toBeDefined()
    })

    it.each([-1, 1.5, "42", "12abc", 2 ** 53])(
      "rejects the variable %j",
      async (value) => {
        const result = await run(
          "query($v: UnsignedInt) { unsigned(in: $v) }",
          {
            v: value,
          }
        )

        expect(result.errors?.[0]?.message).toContain("UnsignedInt cannot")
      }
    )

    it.each(["-1", "1.5", '"42"', '"12abc"', "true"])(
      "rejects the literal %s",
      async (literal) => {
        const result = await run(`{ unsigned(in: ${literal}) }`)

        expect(result.errors).toBeDefined()
      }
    )
  })
})
