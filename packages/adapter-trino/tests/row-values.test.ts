import type { ClientTypeSignature } from "@lakeql/trino-client"
import { describe, expect, it } from "vitest"

import { normalizeRowValue } from "../src/row-values"

function row(fields: [string, ClientTypeSignature][]): ClientTypeSignature {
  return {
    rawType: "row",
    arguments: fields.map(([name, typeSignature]) => ({
      kind: "NAMED_TYPE",
      value: { fieldName: { name }, typeSignature },
    })),
  }
}

const varchar: ClientTypeSignature = { rawType: "varchar", arguments: [] }
const integer: ClientTypeSignature = { rawType: "integer", arguments: [] }
function array(item: ClientTypeSignature): ClientTypeSignature {
  return { rawType: "array", arguments: [{ kind: "TYPE", value: item }] }
}

describe(normalizeRowValue, () => {
  it("zips a positional ROW with the field names of its signature", () => {
    const signature = row([
      ["street name", varchar],
      ["city", varchar],
    ])
    expect(
      normalizeRowValue(["Main Street", "Berlin"], signature)
    ).toStrictEqual({ "street name": "Main Street", city: "Berlin" })
  })

  it("normalizes a ROW nested in a ROW and in an ARRAY", () => {
    const signature = row([
      ["label", varchar],
      [
        "lines",
        array(
          row([
            ["sku code", varchar],
            ["quantity", integer],
          ])
        ),
      ],
    ])
    expect(
      normalizeRowValue(
        [
          "A",
          [
            ["SKU 1", 2],
            ["SKU 2", 3],
          ],
        ],
        signature
      )
    ).toStrictEqual({
      label: "A",
      lines: [
        { "sku code": "SKU 1", quantity: 2 },
        { "sku code": "SKU 2", quantity: 3 },
      ],
    })
  })

  it("keeps a ROW that already is an object", () => {
    const value = { city: "Berlin" }
    expect(normalizeRowValue(value, row([["city", varchar]]))).toBe(value)
  })

  it("passes null, scalars and arrays of scalars through", () => {
    expect(normalizeRowValue(null, row([["city", varchar]]))).toBeNull()
    expect(normalizeRowValue("x", varchar)).toBe("x")
    expect(normalizeRowValue([1, 2], array(integer))).toStrictEqual([1, 2])
    expect(normalizeRowValue(["x"], undefined)).toStrictEqual(["x"])
  })

  it("keeps the positional array when a field has no name", () => {
    const signature: ClientTypeSignature = {
      rawType: "row",
      arguments: [{ kind: "NAMED_TYPE", value: { typeSignature: varchar } }],
    }
    expect(normalizeRowValue(["x"], signature)).toStrictEqual(["x"])
  })

  it("keeps a field named like an object prototype key as an own key", () => {
    const value = normalizeRowValue(
      ["x"],
      row([["__proto__", varchar]])
    ) as Record<string, unknown>
    expect(Object.keys(value)).toStrictEqual(["__proto__"])
  })

  it("throws when the value count does not match the field count", () => {
    expect(() =>
      normalizeRowValue(
        ["x"],
        row([
          ["a", varchar],
          ["b", varchar],
        ])
      )
    ).toThrow(/does not match field count/u)
  })
})
