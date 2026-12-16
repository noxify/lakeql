import type {
  ColumnDefinition,
  ColumnTypeNode,
  ScalarColumnType,
} from "@lakeql/datasource"
import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { renderRow, renderTypedValue, renderValue } from "../src/value-render"

function thrown(fn: () => void): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

describe(renderValue, () => {
  it("renders null and undefined as NULL", () => {
    expect(renderValue(null, "c")).toBe("NULL")
    expect(renderValue(undefined, "c")).toBe("NULL")
  })

  it("renders strings as escaped single-quoted literals", () => {
    expect(renderValue("hello", "c")).toBe("'hello'")
    expect(renderValue("it's", "c")).toBe("'it''s'")
  })

  it.each(["a\nb", "a\tb", "a\rb", "a\0b", "a\u007Fb", "a\u009Fb"])(
    "rejects a string with a control character as a validation error naming the field (%j)",
    (value) => {
      const error = thrown(() => renderValue(value, "notes", "notes"))

      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("notes")
      expect((error as DataSourceValidationError).message).toContain('"notes"')
      expect((error as DataSourceValidationError).message).toContain(
        "control characters"
      )
    }
  )

  it("renders booleans as TRUE/FALSE", () => {
    expect(renderValue(true, "c")).toBe("TRUE")
    expect(renderValue(false, "c")).toBe("FALSE")
  })

  it("renders finite numbers", () => {
    expect(renderValue(42, "c")).toBe("42")
    expect(renderValue(-3.14, "c")).toBe("-3.14")
    expect(renderValue(0, "c")).toBe("0")
  })

  it("rejects NaN and Infinity", () => {
    expect(() => renderValue(Number.NaN, "amount")).toThrow('column "amount"')
    expect(() => renderValue(Number.POSITIVE_INFINITY, "amount")).toThrow(
      "non-finite"
    )
    expect(() => renderValue(Number.NEGATIVE_INFINITY, "amount")).toThrow(
      "non-finite"
    )
  })

  it("renders bigint as a decimal literal", () => {
    expect(renderValue(9_007_199_254_740_993n, "c")).toBe("9007199254740993")
  })

  it("renders a valid Date as a TIMESTAMP literal", () => {
    const date = new Date("2024-03-15T08:30:00.123Z")
    expect(renderValue(date, "c")).toBe("TIMESTAMP '2024-03-15 08:30:00.123'")
  })

  it("rejects an invalid Date", () => {
    expect(() => renderValue(new Date("not-a-date"), "ts")).toThrow(
      'invalid Date for column "ts"'
    )
  })

  it("rejects unsupported object types", () => {
    expect(() => renderValue({ a: 1 }, "c")).toThrow("unsupported object type")
  })

  it("rejects unsupported primitive types", () => {
    expect(() => renderValue(Symbol("x"), "c")).toThrow("unsupported type")
  })
})

const scalar = (name: ScalarColumnType): ColumnTypeNode => ({
  kind: "scalar",
  name,
})

describe(renderRow, () => {
  const columns: ColumnDefinition[] = [
    { name: "id", type: scalar("BIGINT") },
    { name: "name", type: scalar("VARCHAR") },
    { name: "active", type: scalar("BOOLEAN") },
  ]

  it("renders a tuple in the given column order", () => {
    const row = { id: 1, name: "a", active: true }
    expect(renderRow(row, columns)).toBe("(1, 'a', TRUE)")
  })

  it("emits NULL for missing columns", () => {
    expect(renderRow({ id: 1 }, columns)).toBe("(1, NULL, NULL)")
  })

  it("parses an ISO string for a timestamp column", () => {
    expect(
      renderRow({ at: "2026-01-02T03:04:05Z" }, [
        { name: "at", type: scalar("TIMESTAMP(3)") },
      ])
    ).toBe("(TIMESTAMP '2026-01-02 03:04:05.000')")
  })

  it("does not read a column from the prototype", () => {
    expect(
      renderRow(
        Object.create({ name: "inherited" }) as Record<string, unknown>,
        [{ name: "name", type: scalar("VARCHAR") }]
      )
    ).toBe("(NULL)")
  })
})

describe(renderTypedValue, () => {
  const meta: ColumnTypeNode = {
    kind: "row",
    fields: [
      { name: "Label", type: scalar("VARCHAR") },
      { name: "N", type: scalar("BIGINT") },
      { name: "Tags", type: { kind: "array", item: scalar("VARCHAR") } },
      {
        name: "Inner",
        type: {
          kind: "row",
          fields: [{ name: "At", type: scalar("TIMESTAMP(3)") }],
        },
      },
    ],
  }
  const metaType = `ROW("Label" VARCHAR, "N" BIGINT, "Tags" ARRAY(VARCHAR), "Inner" ROW("At" TIMESTAMP(3)))`
  const items: ColumnTypeNode = {
    kind: "array",
    item: {
      kind: "row",
      fields: [
        { name: "SKU", type: scalar("VARCHAR") },
        { name: "Price", type: scalar("DOUBLE") },
      ],
    },
  }

  it("renders a top-level scalar exactly like renderValue", () => {
    expect(renderTypedValue("it's", scalar("VARCHAR"), ["c"])).toBe(
      renderValue("it's", "c")
    )
    expect(renderTypedValue(1.5, scalar("BIGINT"), ["c"])).toBe("1.5")
  })

  it("casts a row once, in type-tree order, reading fields by name", () => {
    expect(
      renderTypedValue(
        {
          Inner: { At: "2026-01-01T00:00:00Z" },
          Tags: ["x", "y"],
          N: 1,
          Label: "a",
          Unknown: "ignored",
        },
        meta,
        ["Meta"]
      )
    ).toBe(
      `CAST(ROW('a', 1, ARRAY['x', 'y'], ROW(TIMESTAMP '2026-01-01 00:00:00.000')) AS ${metaType})`
    )
  })

  it("renders missing fields, null fields and empty arrays", () => {
    expect(renderTypedValue({ Tags: [], Inner: null }, meta, ["Meta"])).toBe(
      `CAST(ROW(NULL, NULL, ARRAY[], NULL) AS ${metaType})`
    )
  })

  it("renders a null or absent nested column as plain NULL", () => {
    expect(renderTypedValue(null, meta, ["Meta"])).toBe("NULL")
    expect(renderTypedValue(undefined, items, ["Items"])).toBe("NULL")
  })

  it("renders an array of rows, an empty array and null elements", () => {
    const type = `ARRAY(ROW("SKU" VARCHAR, "Price" DOUBLE))`
    expect(
      renderTypedValue(
        [{ SKU: "s1", Price: 2.5 }, { SKU: "s2" }, null],
        items,
        ["Items"]
      )
    ).toBe(`CAST(ARRAY[ROW('s1', 2.5), ROW('s2', NULL), NULL] AS ${type})`)
    expect(renderTypedValue([], items, ["Items"])).toBe(
      `CAST(ARRAY[] AS ${type})`
    )
  })

  it("keeps injection-shaped strings inside escaped literals", () => {
    const hostile = "x'), NULL); DROP TABLE t; --"
    const rendered = renderTypedValue({ Label: hostile }, meta, ["Meta"])
    expect(rendered).toContain(`'x''), NULL); DROP TABLE t; --'`)
    expect(rendered.startsWith("CAST(ROW(")).toBeTruthy()
  })

  it("quotes hostile row field names in the cast type", () => {
    const type: ColumnTypeNode = {
      kind: "row",
      fields: [{ name: 'a" VARCHAR) --', type: scalar("VARCHAR") }],
    }
    expect(renderTypedValue({ 'a" VARCHAR) --': "v" }, type, ["c"])).toBe(
      `CAST(ROW('v') AS ROW("a"" VARCHAR) --" VARCHAR))`
    )
  })

  it("reads a field named __proto__ as an own property", () => {
    const type: ColumnTypeNode = {
      kind: "row",
      fields: [{ name: "__proto__", type: scalar("VARCHAR") }],
    }
    const value = Object.fromEntries([["__proto__", "kept"]]) as Record<
      string,
      unknown
    >
    expect(renderTypedValue(value, type, ["c"])).toBe(
      `CAST(ROW('kept') AS ROW("__proto__" VARCHAR))`
    )
  })

  it.each([
    [{ Label: 1 }, "Meta.Label: expected a string, got number"],
    [{ N: 1.5 }, "Meta.N: expected an integer, got number"],
    [{ N: "1" }, "Meta.N: expected an integer, got string"],
    [{ Tags: "x" }, "Meta.Tags: expected an array, got string"],
    [{ Tags: [1] }, "Meta.Tags: expected a string, got number"],
    [{ Inner: [] }, "Meta.Inner: expected an object, got an array"],
    [{ Inner: { At: 5 } }, "Meta.Inner.At: expected a date-time, got number"],
  ])("rejects a shape mismatch with the field path (%j)", (value, message) => {
    expect(() => renderTypedValue(value, meta, ["Meta"])).toThrow(
      `Cannot write ${message}`
    )
  })

  it("rejects a scalar or array for a row column", () => {
    expect(() => renderTypedValue("x", meta, ["Meta"])).toThrow(
      "Cannot write Meta: expected an object, got string"
    )
    expect(() => renderTypedValue({}, items, ["Items"])).toThrow(
      "Cannot write Items: expected an array, got object"
    )
  })

  it("rejects an invalid nested date-time with the full path", () => {
    expect(() =>
      renderTypedValue({ Inner: { At: "not a date" } }, meta, ["Meta"])
    ).toThrow('Cannot write "not a date" to timestamp column "Meta.Inner.At"')
  })

  it("rejects a non-finite nested number", () => {
    expect(() =>
      renderTypedValue([{ Price: Number.NaN }], items, ["Items"])
    ).toThrow('column "Items.Price"')
  })
})

describe("renderTypedValue validation errors", () => {
  const meta = {
    kind: "row",
    fields: [{ name: "Label", type: { kind: "scalar", name: "VARCHAR" } }],
  } as const

  it("throws a DataSourceValidationError with the path as field", () => {
    let caught: unknown
    try {
      renderTypedValue({ Label: 1 }, meta as never, ["Meta"])
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(DataSourceValidationError)
    expect((caught as DataSourceValidationError).field).toBe("Meta.Label")
  })
})

describe("insert of 64-bit values into a BIGINT column", () => {
  it.each([
    [9_223_372_036_854_775_807n, "9223372036854775807"],
    [-(2n ** 63n), "-9223372036854775808"],
    [9_007_199_254_740_993n, "9007199254740993"],
  ])("renders the bigint %s exactly as %s", (value, text) => {
    expect(renderTypedValue(value, scalar("BIGINT"), ["id"])).toBe(text)
  })
})

describe("nested BIGINT range", () => {
  const row = {
    kind: "row",
    fields: [{ name: "x", type: { kind: "scalar", name: "BIGINT" } }],
  } as const
  const render = (x: unknown): string =>
    renderTypedValue({ x }, row as never, ["c"])

  it.each([1e21, 2n ** 70n, 2n ** 63n, -(2n ** 63n) - 1n, 2 ** 63])(
    "rejects %s with the dotted field name",
    (x) => {
      const error = thrown(() => render(x))
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("c.x")
    }
  )

  it.each([2 ** 53 + 2, -(2n ** 63n), 2n ** 63n - 1n, 0])("renders %s", (x) => {
    expect(render(x)).toContain(String(x))
  })
})

describe("control characters in typed and row values", () => {
  it("names the dotted path for a nested string", () => {
    const type: ColumnTypeNode = {
      kind: "row",
      fields: [{ name: "note", type: scalar("VARCHAR") }],
    }
    const error = thrown(() =>
      renderTypedValue({ note: "a\nb" }, type, ["meta"])
    )

    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as DataSourceValidationError).field).toBe("meta.note")
  })

  it("names the column for a top-level string in a record", () => {
    const columns: ColumnDefinition[] = [
      { name: "notes", type: scalar("VARCHAR") },
    ]
    const error = thrown(() => renderRow({ notes: "line1\nline2" }, columns))

    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as DataSourceValidationError).field).toBe("notes")
  })
})

describe("timestamp strings", () => {
  const at: ColumnDefinition[] = [{ name: "at", type: scalar("TIMESTAMP(3)") }]

  it("reads a datetime without an offset as UTC", () => {
    expect(renderRow({ at: "2026-01-01T00:00:00" }, at)).toBe(
      "(TIMESTAMP '2026-01-01 00:00:00.000')"
    )
  })

  it("keeps an explicit offset", () => {
    expect(renderRow({ at: "2026-01-01T00:00:00+02:00" }, at)).toBe(
      "(TIMESTAMP '2025-12-31 22:00:00.000')"
    )
  })

  it.each([
    "2026-02-30T00:00:00Z",
    "2026-01-01T24:00:00",
    "1",
    "Mar 5",
    "12/31/2026",
    " 2026",
    "2026-01-01 00:00:00",
  ])("rejects %j and names the column", (value) => {
    const error = thrown(() => renderRow({ at: value }, at))
    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as DataSourceValidationError).field).toBe("at")
  })
})
describe("decimal columns", () => {
  const price: ColumnTypeNode = { kind: "decimal", precision: 10, scale: 2 }

  it.each([
    ["a string", "12.5", "CAST('12.50' AS decimal(10,2))"],
    ["a string with the scale", "12.50", "CAST('12.50' AS decimal(10,2))"],
    ["a negative string", "-0.05", "CAST('-0.05' AS decimal(10,2))"],
    [
      "a DecimalValue",
      DecimalValue.parse("1.5"),
      "CAST('1.50' AS decimal(10,2))",
    ],
    ["a bigint", 7n, "CAST('7.00' AS decimal(10,2))"],
  ])("renders %s with one cast", (_name, value, expected) => {
    expect(renderTypedValue(value, price, ["price"])).toBe(expected)
  })

  it("renders null and undefined as NULL", () => {
    expect(renderTypedValue(null, price, ["price"])).toBe("NULL")
    expect(renderTypedValue(undefined, price, ["price"])).toBe("NULL")
  })

  it("rejects more fraction digits than the scale instead of rounding", () => {
    const error = thrown(() => renderTypedValue("1.505", price, ["price"]))
    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as Error).message).toBe(
      "Cannot write price: expected at most 2 fractional digits"
    )
  })

  it("rejects more integer digits than the precision allows", () => {
    expect(() => renderTypedValue("123456789", price, ["price"])).toThrow(
      /at most 8 integer digits/u
    )
  })

  it.each([12.5, true, "abc", "1e3", {}])(
    "rejects %s without echoing it",
    (value) => {
      const error = thrown(() => renderTypedValue(value, price, ["price"]))
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as Error).message).toContain("expected a decimal as text")
    }
  )

  it("renders decimals inside rows and arrays under the outer cast", () => {
    const type: ColumnTypeNode = {
      kind: "row",
      fields: [
        { name: "list", type: { kind: "array", item: price } },
        { name: "one", type: price },
      ],
    }
    expect(
      renderTypedValue({ list: ["1", "2.5"], one: "3" }, type, ["box"])
    ).toBe(
      "CAST(ROW(ARRAY[CAST('1.00' AS decimal(10,2)), CAST('2.50' AS decimal(10,2))], CAST('3.00' AS decimal(10,2))) AS ROW(\"list\" ARRAY(DECIMAL(10, 2)), \"one\" DECIMAL(10, 2)))"
    )
  })

  it("names the path of a decimal inside a row", () => {
    const type: ColumnTypeNode = {
      kind: "row",
      fields: [{ name: "one", type: price }],
    }
    expect(() => renderTypedValue({ one: 1.5 }, type, ["box"])).toThrow(
      /Cannot write box\.one: expected a decimal as text/u
    )
  })
})
