// oxlint-disable import/no-named-as-default-member
import type { ParsedColumnType, PrimitiveType } from "@lakeql/datasource"
import fc from "fast-check"
import { describe, expect, it } from "vitest"

import { trinoTypeMapper } from "../src/type-mapper"

type Node =
  | {
      k: "p"
      p: string
      as: PrimitiveType
      parameters?: { precision: number; scale: number }
    }
  | { k: "a"; t: Node }
  | { k: "m"; key: Node; value: Node }
  | { k: "r"; f: { n: string; t: Node }[] }

const primitives: [
  string,
  PrimitiveType,
  { precision: number; scale: number }?,
][] = [
  ["varchar", "String"],
  ["integer", "Integer"],
  ["bigint", "BigInt"],
  ["boolean", "Boolean"],
  ["date", "Date"],
  ["double", "Float"],
  ["varchar(10)", "String"],
  ["char(3)", "String"],
  ["decimal(10,2)", "Decimal", { precision: 10, scale: 2 }],
  ["decimal(10, 2)", "Decimal", { precision: 10, scale: 2 }],
  ["decimal", "Decimal", { precision: 38, scale: 0 }],
  ["timestamp(3)", "DateTime"],
  ["timestamp(3) with time zone", "DateTime"],
  ["timestamp", "DateTime"],
  ["real", "Float"],
  ["json", "String"],
  ["uuid", "String"],
  ["varbinary", "String"],
]

const fieldName = fc.stringMatching(/^[a-z][a-z0-9_]{0,5}$/u)

const tree = fc.letrec<{ node: Node; arr: Node; map: Node; row: Node }>(
  (tie) => ({
    node: fc.oneof(
      { depthSize: "small" },
      fc.constantFrom(...primitives).map(([p, as, parameters]): Node => ({
        k: "p",
        p,
        as,
        ...(parameters === undefined ? {} : { parameters }),
      })),
      tie("arr"),
      tie("map"),
      tie("row")
    ),
    arr: fc.record({ k: fc.constant("a" as const), t: tie("node") }),
    map: fc.record({
      k: fc.constant("m" as const),
      key: tie("node"),
      value: tie("node"),
    }),
    row: fc.record({
      k: fc.constant("r" as const),
      f: fc.uniqueArray(fc.record({ n: fieldName, t: tie("node") }), {
        selector: (x) => x.n,
        minLength: 1,
        maxLength: 3,
      }),
    }),
  })
).node

const render = (n: Node): string => {
  switch (n.k) {
    case "p": {
      return n.p
    }
    case "a": {
      return `array(${render(n.t)})`
    }
    case "m": {
      return `map(${render(n.key)}, ${render(n.value)})`
    }
    default: {
      return `row(${n.f.map((x) => `${x.n} ${render(x.t)}`).join(", ")})`
    }
  }
}

const model = (n: Node): ParsedColumnType => {
  switch (n.k) {
    case "p": {
      return { kind: "primitive", type: n.as, ...n.parameters }
    }
    case "a": {
      return { kind: "array", item: model(n.t) }
    }
    case "m": {
      return { kind: "map", key: model(n.key), value: model(n.value) }
    }
    default: {
      return {
        kind: "row",
        fields: n.f.map((x) => ({ name: x.n, type: model(x.t) })),
      }
    }
  }
}

describe("Trino type parser against a model tree", () => {
  it("parses every generated type text to the model", () => {
    fc.assert(
      fc.property(tree, (n) => {
        expect(trinoTypeMapper.parseColumnType(render(n))).toStrictEqual(
          model(n)
        )
      }),
      { numRuns: 3000, seed: 42 }
    )
  })
})
