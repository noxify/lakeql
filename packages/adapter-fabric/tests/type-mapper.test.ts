import type { PrimitiveType } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { fabricTypeMapper } from "../src/type-mapper"

describe("Fabric type mapper", () => {
  const mapper = fabricTypeMapper
  /** The primitive of a flat parse; Fabric has no nested types. */
  const leaf = (engineType: string): PrimitiveType => {
    const parsed = mapper.parseColumnType(engineType)
    if (parsed.kind !== "primitive") {
      throw new Error(`Expected a primitive, got ${parsed.kind}`)
    }
    return parsed.type
  }

  describe("parseColumnType", () => {
    it.each([
      ["nvarchar", "String"],
      ["varchar", "String"],
      ["char", "String"],
      ["nchar", "String"],
      ["text", "String"],
      ["ntext", "String"],
      ["xml", "String"],
      ["uniqueidentifier", "String"],
      ["varbinary", "String"],
      ["binary", "String"],
      ["int", "Integer"],
      ["bigint", "BigInt"],
      ["smallint", "Integer"],
      ["tinyint", "Integer"],
      ["float", "Float"],
      ["real", "Float"],
      ["decimal", "Decimal"],
      ["numeric", "Decimal"],
      ["money", "Decimal"],
      ["smallmoney", "Decimal"],
      ["bit", "Boolean"],
      ["date", "Date"],
      ["datetime", "DateTime"],
      ["datetime2", "DateTime"],
      ["datetimeoffset", "DateTime"],
      ["smalldatetime", "DateTime"],
      ["time", "DateTime"],
    ] as [string, PrimitiveType][])("maps %s to %s", (engineType, expected) => {
      expect(leaf(engineType)).toBe(expected)
    })

    it("strips type parameters", () => {
      expect(leaf("nvarchar(255)")).toBe("String")
      expect(leaf("decimal(18,4)")).toBe("Decimal")
      expect(leaf("datetime2(7)")).toBe("DateTime")
    })

    it("is case-insensitive", () => {
      expect(leaf("NVARCHAR")).toBe("String")
      expect(leaf("BigInt")).toBe("BigInt")
    })

    it("falls back to String for unknown types", () => {
      expect(leaf("geography")).toBe("String")
      expect(leaf("")).toBe("String")
    })
  })

  describe("decimal parameters (not checked against a real Fabric)", () => {
    it.each([
      ["decimal(18,2)", { precision: 18, scale: 2 }],
      ["numeric(38, 10)", { precision: 38, scale: 10 }],
      ["money", { precision: 19, scale: 4 }],
      ["smallmoney", { precision: 10, scale: 4 }],
      ["MONEY", { precision: 19, scale: 4 }],
    ])("reads %s with its precision and scale", (type, parameters) => {
      expect(mapper.parseColumnType(type)).toStrictEqual({
        kind: "primitive",
        type: "Decimal",
        ...parameters,
      })
    })

    it("keeps a bare decimal without parameters", () => {
      expect(mapper.parseColumnType("decimal")).toStrictEqual({
        kind: "primitive",
        type: "Decimal",
      })
    })
  })

  it("exposes the TypeMapper methods", () => {
    expect(fabricTypeMapper.parseColumnType).toBeTypeOf("function")
  })

  it.each(["constructor", "__proto__", "toString"])(
    "falls back to String for the inherited member name %s",
    (name) => {
      expect(leaf(name)).toBe("String")
    }
  )

  it("reads every type flat: nested type text is a single String leaf", () => {
    expect(mapper.parseColumnType("array(varchar)")).toStrictEqual({
      kind: "primitive",
      type: "String",
    })
    expect(mapper.parseColumnType("row(a int)")).toStrictEqual({
      kind: "primitive",
      type: "String",
    })
  })

  it("never reads a nested or unreadable node", () => {
    for (const type of ["int", "", "map(a, b)", "((", "nvarchar(max)"]) {
      expect(mapper.parseColumnType(type).kind).toBe("primitive")
    }
  })
})
