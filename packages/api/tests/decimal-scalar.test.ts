import { DecimalValue } from "@lakeql/datasource"
import {
  GraphQLObjectType,
  GraphQLSchema,
  execute,
  parse,
  GraphQLList,
} from "graphql"
import { afterEach, describe, expect, it, vi } from "vitest"

import { DecimalScalar } from "../src/scalars"

const schema = new GraphQLSchema({
  query: new GraphQLObjectType({
    name: "Query",
    fields: {
      echo: {
        type: DecimalScalar,
        args: { in: { type: DecimalScalar } },
        resolve: (_source, args: { in?: DecimalValue }) => args.in?.text,
      },
      many: {
        type: new GraphQLList(DecimalScalar),
        args: { in: { type: new GraphQLList(DecimalScalar) } },
        resolve: (_source, args: { in?: DecimalValue[] }) =>
          args.in?.map((value) => value.text),
      },
      raw: {
        type: DecimalScalar,
        resolve: () => 12.5,
      },
      padded: {
        type: DecimalScalar,
        resolve: () => "12.50",
      },
    },
  }),
})
async function run(source: string, variableValues?: Record<string, unknown>) {
  const result = await execute({
    schema,
    document: parse(source),
    variableValues,
  })
  return result.data ? { ...result, data: { ...result.data } } : result
}
describe("Decimal scalar input", () => {
  it.each([
    ["12.50", "12.50"],
    ["12", "12"],
    ["-0.05", "-0.05"],
    ["007.5", "7.5"],
  ])("accepts the string %s", (input, text) => {
    const value = DecimalScalar.parseValue(input) as DecimalValue
    expect(DecimalValue.is(value)).toBeTruthy()
    expect(value.text).toBe(text)
  })

  it.each([
    [12.5, "12.5"],
    [42, "42"],
    [-0.05, "-0.05"],
    [123_456_789_012_345, "123456789012345"],
  ])("accepts the number %s", (input, text) => {
    expect((DecimalScalar.parseValue(input) as DecimalValue).text).toBe(text)
  })

  it.each([
    ["a number with 16 digits", 1_234_567_890_123_456],
    ["a number with an exponent", 1e21],
    ["a rounded double", 0.1 + 0.2],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a bigint", 12n],
    ["a boolean", true],
    ["an object", {}],
    ["an exponent string", "1e3"],
    ["a plus sign", "+1"],
    ["an empty string", ""],
    ["text", "abc"],
    ["more than 76 digits", "1".repeat(77)],
  ])("rejects %s", (_name, input) => {
    expect(() => DecimalScalar.parseValue(input)).toThrow(/Decimal cannot/u)
  })

  it("never puts the rejected value in the message", () => {
    expect(() => DecimalScalar.parseValue("secret-123")).toThrow(
      /^(?!.*secret)/u
    )
  })

  it.each([
    ["12.50", "12.50"],
    ["12", "12"],
    ["-3", "-3"],
  ])("reads the literal %s", async (literal, text) => {
    const result = await run(`{ echo(in: ${literal}) }`)
    expect(result.errors).toBeUndefined()
    expect(result.data).toStrictEqual({ echo: text })
  })

  it("reads a string literal and a list of values", async () => {
    const result = await run('{ many(in: ["1.5", 2, 3.25]) }')
    expect(result.data).toStrictEqual({ many: ["1.5", "2", "3.25"] })
  })

  it("rejects an exponent literal and other literals", async () => {
    for (const literal of ["1.5e3", "true", "null2", "[1]"]) {
      // oxlint-disable-next-line no-await-in-loop
      const result = await run(`{ echo(in: ${literal}) }`).catch(
        (error: unknown) => ({ errors: [error] })
      )
      expect(result.errors).toBeDefined()
    }
  })

  it("reads a variable string and number", async () => {
    const source = "query ($in: Decimal) { echo(in: $in) }"
    const text = await run(source, { in: "1.10" })
    const number = await run(source, { in: 1.1 })
    expect(text.data).toStrictEqual({ echo: "1.10" })
    expect(number.data).toStrictEqual({ echo: "1.1" })
  })
})
describe("Decimal scalar output", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("sends padded text unchanged, without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = await run("{ padded }")
    expect(result.data).toStrictEqual({ padded: "12.50" })
    expect(warn).not.toHaveBeenCalled()
  })

  it.each(["12.50", "0.00", "-3.10", "7"])("serializes %s", (text) => {
    expect(DecimalScalar.serialize(text)).toBe(text)
  })

  it("rejects a number from a resolver", async () => {
    const result = await run("{ raw }")
    expect(result.errors?.[0]?.message).toContain("not decimal text")
  })

  it.each([12n, 1.5, "1e3", "abc", null])("rejects %s", (value) => {
    expect(() => DecimalScalar.serialize(value)).toThrow(/Decimal cannot/u)
  })
})
