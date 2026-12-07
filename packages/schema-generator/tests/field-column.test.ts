import { describe, expect, it } from "vitest"

import {
  AUTO_FILL_NAME_MAX_LENGTH,
  COLUMN_NAME_MAX_LENGTH,
  collectDuplicateColumnIssues,
  collectSemanticIssues,
  effectiveColumn,
  endpointDefinitionSchema,
  fieldColumnSchema,
  fieldDefinitionSchema,
  fieldNamePattern,
  isReservedColumnAlias,
  validateEndpointDefinition,
} from "../src/endpoint-schema"

/** A minimal valid definition, with `overrides` merged over it. */
function definition(overrides: Record<string, unknown> = {}) {
  return {
    version: "2.0",
    tableName: "order_line_items",
    catalog: "hive",
    schema: "analytics_sales",
    fields: [{ name: "order_id", type: "String" }],
    ...overrides,
  }
}

/** An append mutation without partitioning. */
const appendMutation = {
  loadStrategy: "append",
  basePath: "order_line_items",
  partitioning: false,
}

/** A top-level auto-fill field with optional extra keys. */
function autoFill(name: string, extra: Record<string, unknown> = {}) {
  return {
    name,
    type: "DateTime",
    options: { autoFill: "write_timestamp" },
    ...extra,
  }
}

/** Validates and returns the issues, failing the test when valid. */
function issuesOf(value: unknown) {
  const result = validateEndpointDefinition(value)
  expect(result.ok).toBeFalsy()
  return result.ok ? [] : result.issues
}

describe(effectiveColumn, () => {
  it("returns the column when set", () => {
    expect(effectiveColumn({ name: "order_line", column: "Order-Line" })).toBe(
      "Order-Line"
    )
  })

  it("falls back to the name", () => {
    expect(effectiveColumn({ name: "order_id" })).toBe("order_id")
  })
})

describe("field name pattern", () => {
  it.each(["_ok", "a", "order_id", "A1_b2", "a".repeat(128), "_"])(
    "accepts %s",
    (name) => {
      expect(fieldNamePattern.test(name)).toBeTruthy()
    }
  )

  it.each([
    "__bad",
    "__proto__",
    "1abc",
    "order-id",
    "order id",
    "",
    "a".repeat(129),
  ])("rejects %s", (name) => {
    expect(fieldNamePattern.test(name)).toBeFalsy()
  })
})

describe("column rules", () => {
  it.each([
    "Order-Line",
    "order line",
    "Order.Line",
    'quote"d',
    "a".repeat(COLUMN_NAME_MAX_LENGTH),
    "ünïcode",
    // A plain `total_records` is a real column name, not a generated alias.
    "total_records",
  ])("accepts %s", (column) => {
    expect(fieldColumnSchema.safeParse(column).success).toBeTruthy()
  })

  it.each([
    ["empty", ""],
    ["too long", "a".repeat(COLUMN_NAME_MAX_LENGTH + 1)],
    ["NUL", "a\u0000b"],
    ["C0 control", "a\u001Fb"],
    ["tab", "a\tb"],
    ["DEL", "a\u007Fb"],
    ["total-records alias", "__lakeql_total_records"],
    ["total-records alias in other case", "__LakeQL_Total_Records"],
    ["record-present alias", "__lakeql_record_present"],
    ["record-present alias in other case", "__LakeQL_Record_Present"],
  ])("rejects %s", (_label, column) => {
    expect(fieldColumnSchema.safeParse(column).success).toBeFalsy()
  })

  it("detects the reserved aliases case-insensitively", () => {
    expect(isReservedColumnAlias("__LAKEQL_TOTAL_RECORDS")).toBeTruthy()
    expect(isReservedColumnAlias("total_records")).toBeFalsy()
  })

  it("keeps column on every field variant", () => {
    const fields = [
      { name: "a", column: "A-1", type: "String" },
      { name: "b", column: "B-1", type: "Integer" },
      { name: "c", column: "C-1", type: "Float" },
      { name: "d", column: "D-1", type: "Boolean" },
      { name: "e", column: "E-1", type: "Date" },
      { name: "f", column: "F-1", type: "DateTime" },
      {
        name: "g",
        column: "G-1",
        type: "Object",
        fields: [{ name: "h", column: "H-1", type: "String" }],
      },
      {
        name: "i",
        column: "I-1",
        type: "Array",
        items: {
          type: "Object",
          fields: [{ name: "j", column: "J-1", type: "String" }],
        },
      },
    ]
    for (const field of fields) {
      expect(fieldDefinitionSchema.parse(field)).toStrictEqual(field)
    }
  })

  it("rejects an invalid column on a nested field with its path", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [
          {
            name: "address",
            type: "Object",
            fields: [{ name: "street", column: "", type: "String" }],
          },
        ],
      })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual([
      "fields",
      0,
      "fields",
      0,
      "column",
    ])
  })
})

describe("auto-fill length cap", () => {
  it("accepts name and column of 122 characters", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [
          autoFill("a".repeat(AUTO_FILL_NAME_MAX_LENGTH), {
            column: "b".repeat(AUTO_FILL_NAME_MAX_LENGTH),
          }),
        ],
        mutation: appendMutation,
      })
    )
    expect(result.success).toBeTruthy()
  })

  it("rejects a name of 123 characters at the name path", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [autoFill("a".repeat(AUTO_FILL_NAME_MAX_LENGTH + 1))],
        mutation: appendMutation,
      })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual(["fields", 0, "name"])
  })

  it("rejects a column of 123 characters at the column path", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [
          autoFill("created_at", {
            column: "b".repeat(AUTO_FILL_NAME_MAX_LENGTH + 1),
          }),
        ],
        mutation: appendMutation,
      })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual(["fields", 0, "column"])
  })
})

describe(collectDuplicateColumnIssues, () => {
  it("reports two fields that share a column", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "order_line", column: "Order-Line", type: "String" },
          { name: "line", column: "Order-Line", type: "String" },
        ],
      })
    )
    expect(issues).toStrictEqual([
      {
        kind: "duplicate_column",
        path: ["fields", 1, "column"],
        message:
          'Field "line" uses column "Order-Line", which collides with column "Order-Line" of field "order_line" at level: root',
        name: "line",
        column: "Order-Line",
        level: [],
      },
    ])
  })

  it("reports a name that equals another field's column", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "a", column: "b", type: "String" },
          { name: "b", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", 1, "name"],
      name: "b",
      column: "b",
    })
  })

  it("compares case-insensitively and names both spellings", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "order_line", column: "Order-Line", type: "String" },
          { name: "order_line_2", column: "order-line", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.message).toContain('"order-line"')
    expect(issues[0]?.message).toContain('"Order-Line"')
    expect(issues[0]).toMatchObject({ column: "order-line" })
  })

  it("compares names without a column case-insensitively", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "Value", type: "String" },
          { name: "value", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.kind).toBe("duplicate_column")
  })

  it("reports a collision per nesting level with its level", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "address",
            type: "Object",
            fields: [
              { name: "street", column: "Street-1", type: "String" },
              { name: "road", column: "street-1", type: "String" },
            ],
          },
          { name: "id", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", 0, "fields", 1, "column"],
      level: ["address"],
    })
  })

  it("reports a collision inside Array items", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "lines",
            type: "Array",
            items: {
              type: "Object",
              fields: [
                { name: "a", column: "x", type: "String" },
                { name: "b", column: "x", type: "String" },
              ],
            },
          },
        ],
      })
    )
    expect(issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", 0, "items", "fields", 1, "column"],
      level: ["lines", "items"],
    })
  })

  it("does not report the same column on different levels", () => {
    const result = validateEndpointDefinition(
      definition({
        fields: [
          { name: "id", type: "String" },
          {
            name: "address",
            type: "Object",
            fields: [{ name: "id", type: "String" }],
          },
        ],
      })
    )
    expect(result.ok).toBeTruthy()
  })

  it("does not repeat a duplicate_field as a duplicate_column", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "order_id", type: "String" },
          { name: "order_id", type: "Integer" },
        ],
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["duplicate_field"])
  })

  it("reports a field whose column collides with an auto-fill companion", () => {
    const issues = issuesOf(
      definition({
        fields: [
          autoFill("created_at"),
          {
            name: "year_of_creation",
            column: "created_at_year",
            type: "Integer",
          },
        ],
        mutation: appendMutation,
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", 1, "column"],
      name: "year_of_creation",
      column: "created_at_year",
    })
    expect(issues[0]?.message).toContain("auto-fill companion column")
  })

  it("derives the companion columns from the column of the field", () => {
    const issues = issuesOf(
      definition({
        fields: [
          autoFill("created_at", { column: "Created-At" }),
          {
            name: "year_of_creation",
            column: "created-at_year",
            type: "Integer",
          },
        ],
        mutation: appendMutation,
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_column",
      path: ["fields", 1, "column"],
    })
  })

  it("leaves a companion name clash to reserved_name even with another column", () => {
    const result = validateEndpointDefinition(
      definition({
        fields: [
          autoFill("created_at", { column: "Created-At" }),
          { name: "created_at_year", column: "year", type: "Integer" },
        ],
        mutation: appendMutation,
      })
    )
    // The API name still collides with the companion name (reserved_name).
    expect(result.ok).toBeFalsy()
    expect(
      result.ok ? [] : result.issues.map((issue) => issue.kind)
    ).toStrictEqual(["reserved_name"])
  })

  it("leaves a name that equals a companion name to reserved_name", () => {
    const issues = issuesOf(
      definition({
        fields: [
          autoFill("created_at"),
          { name: "created_at_year", type: "Integer" },
        ],
        mutation: appendMutation,
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["reserved_name"])
  })

  it("skips entries it cannot interpret and never throws", () => {
    expect(
      collectDuplicateColumnIssues({
        fields: [null, 1, { name: 1 }, { name: "a", column: 5 }, { name: "a" }],
      })
    ).toStrictEqual([])
    expect(collectDuplicateColumnIssues({ fields: "nope" })).toStrictEqual([])
  })

  it("is part of the semantic checks, after the duplicate-field check", () => {
    const issues = collectSemanticIssues({
      fields: [
        { name: "a", type: "String" },
        { name: "a", type: "String" },
        { name: "b", column: "B", type: "String" },
        { name: "c", column: "b", type: "String" },
      ],
    })
    expect(issues.map((issue) => issue.kind)).toStrictEqual([
      "duplicate_field",
      "duplicate_column",
    ])
  })
})

describe("field name `__proto__`", () => {
  it("is rejected by the name pattern, not by a separate rule", () => {
    const result = fieldDefinitionSchema.safeParse({
      name: "__proto__",
      type: "String",
    })
    expect(result.success).toBeFalsy()
    expect(result.error?.issues).toHaveLength(1)
    expect(result.error?.issues[0]?.code).toBe("invalid_format")
  })
})
