// oxlint-disable import/no-named-as-default-member
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { createTypeMapper } from "../src/type-mapper-factory"
import type { ColumnTypeParser } from "../src/type-mapper-factory"
import type { PrimitiveType, TypeMapper } from "../src/types/type-mapper"

/** The primitive of a flat (leaf) parse; fails for any other node. */
function leaf(mapper: TypeMapper, engineType: string): PrimitiveType {
  const parsed = mapper.parseColumnType(engineType)
  if (parsed.kind !== "primitive") {
    throw new Error(`Expected a primitive, got ${parsed.kind}`)
  }
  return parsed.type
}

const mapper = createTypeMapper({
  toPrimitive: {
    varchar: "String",
    decimal: "Decimal",
    row: "Integer",
    "timestamp with time zone": "DateTime",
  },
})

/** The normalization before the change, kept as the reference. */
function legacyNormalize(engineType: string): string {
  return engineType
    .toLowerCase()
    .replaceAll(/\(.*\)/gu, "")
    .trim()
}

const parse: ColumnTypeParser = (engineType, toPrimitive) =>
  engineType.startsWith("list<")
    ? {
        kind: "array",
        item: { kind: "primitive", type: toPrimitive("VARCHAR(3)") },
      }
    : { kind: "unreadable", sourceType: engineType }

describe(createTypeMapper, () => {
  it("strips type parameters, case and whitespace before the lookup", () => {
    expect(leaf(mapper, "VARCHAR(255)")).toBe("String")
    expect(leaf(mapper, " decimal(10, 2) ")).toBe("Decimal")
    expect(leaf(mapper, "row(a varchar(10), b int)")).toBe("Integer")
    expect(leaf(mapper, "timestamp(3) with time zone")).toBe("DateTime")
    expect(leaf(mapper, "unknown(1)")).toBe("String")
  })

  it("normalizes exactly like the former greedy /\\(.*\\)/ pattern", () => {
    // Single-line input over a small alphabet, so parentheses are frequent.
    const alphabet = fc.constantFrom("(", ")", "a", "B", " ", ",", "1")
    fc.assert(
      fc.property(fc.array(alphabet, { maxLength: 40 }), (chars) => {
        const input = chars.join("")
        const reference = legacyNormalize(input)
        // A lookup hit proves equal keys; probe with the reference as table key.
        const probe = createTypeMapper({
          toPrimitive: { [reference]: "Boolean" },
        })
        expect(leaf(probe, input)).toBe("Boolean")
      }),
      { numRuns: 500 }
    )
  })

  it("runs in linear time on input that made the regex backtrack", () => {
    const hostile = "(".repeat(200_000)
    const started = performance.now()
    expect(leaf(mapper, hostile)).toBe("String")
    expect(performance.now() - started).toBeLessThan(200)
  })

  it.each([
    "constructor",
    "__proto__",
    "tostring",
    "valueof",
    "Constructor",
    "__PROTO__",
  ])("falls back to String for the inherited member name %s", (name) => {
    expect(leaf(mapper, name)).toBe("String")
  })

  it("maps an own __proto__ key to its value", () => {
    const own = createTypeMapper({
      toPrimitive: Object.fromEntries([["__proto__", "Integer"]]),
    })
    expect(leaf(own, "__proto__")).toBe("Integer")
    expect(leaf(own, "__PROTO__")).toBe("Integer")
  })

  it("hands the leaf mapper to a custom parser", () => {
    const custom = createTypeMapper({
      toPrimitive: { varchar: "String" },
      parse,
    })
    expect(custom.parseColumnType("list<x>")).toStrictEqual({
      kind: "array",
      item: { kind: "primitive", type: "String" },
    })
    expect(custom.parseColumnType("other")).toStrictEqual({
      kind: "unreadable",
      sourceType: "other",
    })
  })

  it("reads a flat type as one primitive without a parser", () => {
    expect(mapper.parseColumnType("array(varchar)")).toStrictEqual({
      kind: "primitive",
      type: "String",
    })
  })
})
