import { describe, expect, it } from "vitest"

import {
  EMPTY_PARTITION_SEGMENTS_MESSAGE,
  checkPartitionSegment,
  collapseEmptyPartitioning,
  collectDuplicateFieldIssues,
  collectPartitionIssues,
  collectPatternIssues,
  collectReservedNameIssues,
  collectSemanticIssues,
  endpointDefinitionSchema,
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

/** An append mutation with the given partitioning. */
function appendMutation(partitioning: unknown) {
  return { loadStrategy: "append", basePath: "order_line_items", partitioning }
}

/** Validates and returns the issues, failing the test when valid. */
function issuesOf(value: unknown) {
  const result = validateEndpointDefinition(value)
  expect(result.ok).toBeFalsy()
  return result.ok ? [] : result.issues
}

describe("validateEndpointDefinition - valid input", () => {
  it("returns the parsed definition", () => {
    const input = definition({ mutation: appendMutation("order_id") })
    const result = validateEndpointDefinition(input)
    expect(result).toStrictEqual({
      ok: true,
      definition: endpointDefinitionSchema.parse(input),
    })
  })
})

describe("validateEndpointDefinition - version stage", () => {
  it("rejects a wrong version", () => {
    const issues = issuesOf(definition({ version: "1.0" }))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ kind: "version", path: ["version"] })
    expect(issues[0]?.message).toContain('"1.0"')
  })

  it("counts a missing version as unsupported", () => {
    const { version: _version, ...withoutVersion } = definition()
    const issues = issuesOf(withoutVersion)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.kind).toBe("version")
    expect(issues[0]?.message).toContain("v1 is no longer supported")
  })

  it("points at defineEndpoint when version is missing and fields is a record", () => {
    const { version: _version, ...withoutVersion } = definition({
      fields: { order_id: { type: "String" } },
    })
    const issues = issuesOf(withoutVersion)
    expect(issues).toHaveLength(1)
    expect(issues[0]?.kind).toBe("version")
    expect(issues[0]?.message).toContain("defineEndpoint")
    expect(issues[0]?.message).not.toContain("v1 is no longer supported")
  })

  it("rejects a value that is not an object", () => {
    expect(issuesOf(null)[0]?.kind).toBe("version")
    expect(issuesOf("text")[0]?.kind).toBe("version")
  })

  it("stops before the schema stage", () => {
    const issues = issuesOf(definition({ version: "1.0", tableName: "1bad" }))
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["version"])
  })
})

describe("validateEndpointDefinition - schema stage", () => {
  it("reports schema issues with their path", () => {
    const issues = issuesOf(definition({ tableName: "1bad" }))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ kind: "schema", path: ["tableName"] })
  })

  it("stops before the semantic stage", () => {
    const issues = issuesOf(
      definition({
        tableName: "1bad",
        fields: [
          { name: "order_id", type: "String" },
          { name: "order_id", type: "String" },
        ],
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["schema"])
  })

  it("reports an empty partitioning string once, with the neutral message", () => {
    const issues = issuesOf(definition({ mutation: appendMutation("") }))
    expect(issues).toStrictEqual([
      {
        kind: "schema",
        path: ["mutation", "partitioning"],
        message: EMPTY_PARTITION_SEGMENTS_MESSAGE,
      },
    ])
  })

  it("keeps the schema's own messages for a non-empty invalid partitioning", () => {
    const issues = issuesOf(definition({ mutation: appendMutation("a//b") }))
    expect(issues.length).toBeGreaterThan(0)
    expect(issues.map((issue) => issue.message)).not.toContain(
      EMPTY_PARTITION_SEGMENTS_MESSAGE
    )
  })
})

describe("validateEndpointDefinition - semantic stage", () => {
  it("reports a duplicate top-level field name", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "order_id", type: "String" },
          { name: "order_id", type: "Integer" },
        ],
      })
    )
    expect(issues).toStrictEqual([
      {
        kind: "duplicate_field",
        path: ["fields", 1, "name"],
        message: 'Duplicate field "order_id" at level: root',
        name: "order_id",
        level: [],
      },
    ])
  })

  it("reports a duplicate inside an Object field", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "address",
            type: "Object",
            fields: [
              { name: "street", type: "String" },
              { name: "street", type: "String" },
            ],
          },
          { name: "id", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_field",
      path: ["fields", 0, "fields", 1, "name"],
      name: "street",
      level: ["address"],
    })
  })

  it("reports a duplicate inside Array items", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "lines",
            type: "Array",
            items: {
              type: "Object",
              fields: [
                { name: "sku", type: "String" },
                { name: "sku", type: "String" },
              ],
            },
          },
          { name: "id", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "duplicate_field",
      path: ["fields", 0, "items", "fields", 1, "name"],
      name: "sku",
      level: ["lines", "items"],
    })
  })

  it("reports a collision with an auto-fill companion column", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "created_at",
            type: "DateTime",
            options: { autoFill: "write_timestamp" },
          },
          { name: "created_at_year", type: "Integer" },
        ],
        mutation: appendMutation(false),
      })
    )
    expect(issues).toStrictEqual([
      {
        kind: "reserved_name",
        path: ["fields", 1, "name"],
        message:
          'Field "created_at_year" collides with a reserved auto-fill companion column "created_at_year". Rename the field.',
        name: "created_at_year",
        reservedName: "created_at_year",
      },
    ])
  })

  it("reports a partition segment naming no field", () => {
    const issues = issuesOf(definition({ mutation: appendMutation("ghost") }))
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "partition",
      path: ["mutation", "partitioning"],
    })
    expect(issues[0]?.message).toContain("does not exist")
  })

  it("reports a partition segment naming several fields", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "region", type: "String" },
          { name: "region", type: "String" },
        ],
        mutation: appendMutation("region"),
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual([
      "duplicate_field",
      "partition",
    ])
    expect(issues[1]?.message).toContain("more than one field")
  })

  it.each([
    [
      "Object",
      {
        name: "address",
        type: "Object",
        fields: [{ name: "street", type: "String" }],
      },
    ],
    ["Array", { name: "address", type: "Array", items: { type: "String" } }],
  ])("reports a partition segment naming an %s field", (type, field) => {
    const issues = issuesOf(
      definition({
        fields: [field, { name: "id", type: "String" }],
        mutation: appendMutation("address"),
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "partition",
      path: ["mutation", "partitioning"],
    })
    expect(issues[0]?.message).toContain(`${type} field "address"`)
  })

  it.each([
    ["a:year/b:year", "year"],
    ["a:year/a:year", "year"],
    ["year/a:year", "year"],
    ["region/region", "region"],
  ])("reports partitioning %s that writes the Hive key twice", (value, key) => {
    const fields = [
      { name: "a", type: "DateTime" },
      { name: "b", type: "DateTime" },
      { name: "year", type: "String" },
      { name: "region", type: "String" },
    ]
    const issues = issuesOf(
      definition({ fields, mutation: appendMutation(value) })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "partition",
      path: ["mutation", "partitioning"],
    })
    expect(issues[0]?.message).toContain(`"${key}"`)
    expect(issues[0]?.message).toContain("more than once")
  })

  it("accepts date components of one field that write distinct keys", () => {
    const fields = [{ name: "a", type: "DateTime" }]
    const result = validateEndpointDefinition(
      definition({ fields, mutation: appendMutation("a:year/a:month") })
    )
    expect(result.ok).toBeTruthy()
  })

  it("does not report a segment the schema stage already covers", () => {
    const fields = [
      {
        name: "created_at",
        type: "DateTime",
        options: { autoFill: "write_timestamp" },
      },
    ]
    const issues = issuesOf(
      definition({ fields, mutation: appendMutation("created_at_year") })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["schema"])
  })

  it("reports a regex pattern that does not compile", () => {
    const issues = issuesOf(
      definition({
        fields: [
          { name: "order_id", type: "String" },
          {
            name: "sku",
            type: "String",
            options: {
              validations: [
                { type: "email" },
                { type: "regex", pattern: "(unclosed" },
              ],
            },
          },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "pattern",
      path: ["fields", 1, "options", "validations", 1, "pattern"],
    })
    expect(issues[0]?.message).toContain("(unclosed")
  })

  it("reports a bad pattern inside a nested field", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "address",
            type: "Object",
            fields: [
              {
                name: "street",
                type: "String",
                options: { validations: [{ type: "regex", pattern: "[" }] },
              },
            ],
          },
          { name: "id", type: "String" },
        ],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]?.path).toStrictEqual([
      "fields",
      0,
      "fields",
      0,
      "options",
      "validations",
      0,
      "pattern",
    ])
  })

  it("collects every semantic issue in the fixed order", () => {
    const issues = issuesOf(
      definition({
        fields: [
          {
            name: "created_at",
            type: "DateTime",
            options: { autoFill: "write_timestamp" },
          },
          { name: "created_at_month", type: "Integer" },
          { name: "sku", type: "String" },
          {
            name: "sku",
            type: "String",
            options: { validations: [{ type: "regex", pattern: "(" }] },
          },
        ],
        mutation: appendMutation("ghost"),
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual([
      "duplicate_field",
      "reserved_name",
      "partition",
      "pattern",
    ])
  })
})

describe("semantic checks on a schema-rejected candidate", () => {
  const candidate = {
    fields: [
      { name: "sku", type: "Bogus" },
      {
        name: "sku",
        type: "String",
        options: { validations: [{ type: "regex", pattern: "(" }] },
      },
    ],
    mutation: { partitioning: "sku" },
  }

  it("still runs every check", () => {
    expect(endpointDefinitionSchema.safeParse(candidate).success).toBeFalsy()
    expect(collectDuplicateFieldIssues(candidate)).toHaveLength(1)
    expect(collectPartitionIssues(candidate)).toHaveLength(1)
    expect(collectPatternIssues(candidate)).toHaveLength(1)
    expect(collectSemanticIssues(candidate).map((i) => i.kind)).toStrictEqual([
      "duplicate_field",
      "partition",
      "pattern",
    ])
  })

  it("skips what it cannot interpret instead of throwing", () => {
    const garbage = [
      {},
      { fields: "x", mutation: 3 },
      { fields: [null, 1, "a", [], { name: 5 }], mutation: false },
      { fields: [{ name: "a", options: "x" }], mutation: { partitioning: 1 } },
      { fields: [{ name: "a", type: "Object", fields: "x" }] },
    ]
    for (const value of garbage) {
      expect(collectSemanticIssues(value)).toStrictEqual([])
    }
    expect(
      collectReservedNameIssues({ fields: [null, { name: 1 }] })
    ).toStrictEqual([])
  })
})

describe(checkPartitionSegment, () => {
  const fields = [
    { name: "region", type: "String" },
    { name: "created_at", type: "DateTime" },
    { name: "tags", type: "Array", items: { type: "String" } },
  ]

  it("accepts a primitive field, bare or with a component", () => {
    expect(checkPartitionSegment(fields, "region")).toBeUndefined()
    expect(checkPartitionSegment(fields, "created_at:year")).toBeUndefined()
  })

  it("classifies missing and container segments", () => {
    expect(checkPartitionSegment(fields, "ghost")).toBe("missing")
    expect(checkPartitionSegment(fields, "tags")).toBe("Array")
  })

  it("skips a segment with invalid syntax", () => {
    expect(checkPartitionSegment(fields, "ghost:bogus")).toBeUndefined()
    expect(checkPartitionSegment(fields, "")).toBeUndefined()
  })
})

describe(collapseEmptyPartitioning, () => {
  it("replaces the issues at mutation.partitioning with one", () => {
    const issues = [
      { path: ["tableName"], message: "a" },
      { path: ["mutation", "partitioning"], message: "b" },
      { path: ["mutation", "partitioning"], message: "c" },
      { path: ["mutation", "basePath"], message: "d" },
    ]
    expect(collapseEmptyPartitioning(issues, "neutral")).toStrictEqual([
      { path: ["tableName"], message: "a" },
      { path: ["mutation", "partitioning"], message: "neutral" },
      { path: ["mutation", "basePath"], message: "d" },
    ])
  })
})

describe("field name `__proto__`", () => {
  const protoField = { name: "__proto__", type: "String" }

  it("is rejected at the top level", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({ fields: [protoField] })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual(["fields", 0, "name"])
  })

  it("is rejected in a nested Object field", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [{ name: "address", type: "Object", fields: [protoField] }],
      })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual([
      "fields",
      0,
      "fields",
      0,
      "name",
    ])
  })

  it("is rejected in an Array item field", () => {
    const result = endpointDefinitionSchema.safeParse(
      definition({
        fields: [
          {
            name: "lines",
            type: "Array",
            items: { type: "Object", fields: [protoField] },
          },
        ],
      })
    )
    expect(result.success).toBeFalsy()
    expect(result.error?.issues[0]?.path).toStrictEqual([
      "fields",
      0,
      "items",
      "fields",
      0,
      "name",
    ])
  })

  it("is reported by the validator as a schema issue", () => {
    const issues = issuesOf(definition({ fields: [protoField] }))
    expect(issues[0]).toMatchObject({
      kind: "schema",
      path: ["fields", 0, "name"],
    })
  })

  it("leaves other names that look similar valid", () => {
    expect(
      endpointDefinitionSchema.safeParse(
        definition({
          fields: [
            { name: "_proto_", type: "String" },
            { name: "constructor", type: "String" },
          ],
        })
      ).success
    ).toBeTruthy()
  })
})
