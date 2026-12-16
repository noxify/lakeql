import type { GraphQLInputObjectType } from "graphql"
import { describe, expect, it } from "vitest"

import { builder } from "../src/builder"

describe("integer comparison types", () => {
  const schema = builder.toSchema()

  it.each([
    ["BigIntFieldComparison", "BigInt"],
    ["UnsignedIntFieldComparison", "UnsignedInt"],
    ["IntFieldComparison", "Int"],
  ])("%s has the Int operators on %s", (name, scalar) => {
    const type = schema.getType(name)

    expect(type).toBeDefined()

    const fields = (type as GraphQLInputObjectType).getFields()

    expect(Object.keys(fields).toSorted()).toStrictEqual([
      "eq",
      "gt",
      "gte",
      "in",
      "lt",
      "lte",
      "neq",
      "notIn",
    ])
    expect(String(fields["eq"]?.type)).toBe(scalar)
    expect(String(fields["in"]?.type)).toBe(`[${scalar}!]`)
  })
})
