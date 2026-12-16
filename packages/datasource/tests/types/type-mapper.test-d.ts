import { describe, expectTypeOf, it } from "vitest"

import type {
  ParsedColumnType,
  ParsedRowField,
  PrimitiveType,
  TypeMapper,
} from "../../src/index"

const describeKind = (type: ParsedColumnType): string => {
  switch (type.kind) {
    case "primitive":
    case "array":
    case "row":
    case "map":
    case "unreadable": {
      return type.kind
    }
    default: {
      expectTypeOf(type).toBeNever()
      return ""
    }
  }
}

describe("the type mapper contract", () => {
  it("parses an engine type into a ParsedColumnType and has no leaf-only hook", () => {
    expectTypeOf<TypeMapper["parseColumnType"]>().toEqualTypeOf<
      (engineType: string) => ParsedColumnType
    >()
    expectTypeOf<keyof TypeMapper>().toEqualTypeOf<"parseColumnType">()
  })

  it("closes ParsedColumnType over five kinds", () => {
    expectTypeOf<ParsedColumnType["kind"]>().toEqualTypeOf<
      "primitive" | "array" | "row" | "map" | "unreadable"
    >()
  })

  it("narrows by kind", () => {
    expectTypeOf<
      Extract<ParsedColumnType, { kind: "primitive" }>["type"]
    >().toEqualTypeOf<PrimitiveType>()
    expectTypeOf<
      Extract<ParsedColumnType, { kind: "row" }>["fields"]
    >().toEqualTypeOf<readonly ParsedRowField[]>()
    expectTypeOf<
      Extract<ParsedColumnType, { kind: "map" }>["key"]
    >().toEqualTypeOf<ParsedColumnType>()
    expectTypeOf<
      Extract<ParsedColumnType, { kind: "unreadable" }>["sourceType"]
    >().toBeString()
  })

  it("is handled by an exhaustive switch", () => {
    expectTypeOf(describeKind).returns.toBeString()
  })
})
