// oxlint-disable import/no-named-as-default-member
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { createTypeMapper } from "../src/type-mapper-factory"

const toEngine = {
  String: "VARCHAR",
  Integer: "BIGINT",
  Float: "DOUBLE",
  Boolean: "BOOLEAN",
  Date: "DATE",
  DateTime: "TIMESTAMP",
} as const

const mapper = createTypeMapper({
  toPrimitive: {
    varchar: "String",
    decimal: "Float",
    row: "Integer",
    "timestamp with time zone": "DateTime",
  },
  toEngine,
})

/** The normalization before the change, kept as the reference. */
function legacyNormalize(engineType: string): string {
  return engineType
    .toLowerCase()
    .replaceAll(/\(.*\)/gu, "")
    .trim()
}

describe(createTypeMapper, () => {
  it("strips type parameters, case and whitespace before the lookup", () => {
    expect(mapper.toPrimitiveType("VARCHAR(255)")).toBe("String")
    expect(mapper.toPrimitiveType(" decimal(10, 2) ")).toBe("Float")
    expect(mapper.toPrimitiveType("row(a varchar(10), b int)")).toBe("Integer")
    expect(mapper.toPrimitiveType("timestamp(3) with time zone")).toBe(
      "DateTime"
    )
    expect(mapper.toPrimitiveType("unknown(1)")).toBe("String")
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
          toEngine,
        })
        expect(probe.toPrimitiveType(input)).toBe("Boolean")
      }),
      { numRuns: 500 }
    )
  })

  it("runs in linear time on input that made the regex backtrack", () => {
    const hostile = "(".repeat(200_000)
    const started = performance.now()
    expect(mapper.toPrimitiveType(hostile)).toBe("String")
    expect(performance.now() - started).toBeLessThan(200)
  })
})
