import { parseColumns } from "@lakeql/column-parser"
import * as fc from "fast-check"
import { describe, expect, it } from "vitest"

type Node =
  | { k: "p"; p: string }
  | { k: "a"; t: Node }
  | { k: "r"; f: { n: string; t: Node }[] }

const primitives = [
  "varchar",
  "integer",
  "bigint",
  "boolean",
  "date",
  "double",
  "varchar(10)",
  "char(3)",
  "decimal(10,2)",
  "decimal(10, 2)",
  "timestamp(3)",
  "timestamp(3) with time zone",
  "timestamp",
  "real",
  "json",
  "uuid",
  "varbinary",
  "time(3)",
]

const fieldName = fc.stringMatching(/^[a-z][a-z0-9_]{0,5}$/u)

const tree = fc.letrec<{ node: Node; arr: Node; row: Node }>((tie) => ({
  node: fc.oneof(
    { depthSize: "small" },
    fc.constantFrom(...primitives).map((p): Node => ({ k: "p", p })),
    tie("arr"),
    tie("row")
  ),
  arr: fc.record({ k: fc.constant("a" as const), t: tie("node") }),
  row: fc.record({
    k: fc.constant("r" as const),
    f: fc.uniqueArray(fc.record({ n: fieldName, t: tie("node") }), {
      selector: (x) => x.n,
      minLength: 1,
      maxLength: 3,
    }),
  }),
})).node

const render = (n: Node): string =>
  n.k === "p"
    ? n.p
    : n.k === "a"
      ? `array(${render(n.t)})`
      : `row(${n.f.map((x) => `${x.n} ${render(x.t)}`).join(", ")})`

const model = (n: Node): unknown =>
  n.k === "p"
    ? n.p
    : n.k === "a"
      ? [model(n.t)]
      : Object.fromEntries(n.f.map((x) => [x.n, model(x.t)]))

describe("parseColumns against a model tree", () => {
  it("parses every generated type tree to the model", () => {
    fc.assert(
      fc.property(tree, (n) => {
        const got = parseColumns([
          { name: "c", type: render(n), extra: "", description: "" },
        ]).c
        expect(got).toStrictEqual(model(n))
      }),
      { numRuns: 3000, seed: 42 }
    )
  })
})
