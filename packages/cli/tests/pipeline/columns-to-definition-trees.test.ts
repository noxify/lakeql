import { trinoTypeMapper } from "@lakeql/adapter-trino"
import type { ParsedColumnType, MapFormat } from "@lakeql/datasource"
import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { columnsToDefinition } from "@/pipeline/columns-to-definition"
import type { ParsedColumn } from "@/pipeline/columns-to-definition"

import { parseDuckDbType } from "../support/duckdb-types"

const string: ParsedColumnType = { kind: "primitive", type: "String" }
const integer: ParsedColumnType = { kind: "primitive", type: "Integer" }

function convert(
  columns: ParsedColumn[],
  options: { mapFormat?: MapFormat } = {}
) {
  const warnings: string[] = []
  const definition = columnsToDefinition({
    tableName: "t",
    catalog: "c",
    schema: "s",
    columns,
    onWarning: (message) => warnings.push(message),
    ...options,
  })
  // An endpoint needs one filterable field; the cases below may have none.
  const verdict = validateEndpointDefinition({
    ...definition,
    fields: [
      ...definition.fields,
      { name: "pk_for_validation", type: "String" },
    ],
  })
  expect(JSON.stringify(verdict)).toContain('"ok":true')
  return { definition, warnings }
}

describe("columnsToDefinition with ClickHouse trees", () => {
  it("turns Nullable and LowCardinality leaves into plain fields", () => {
    const { definition, warnings } = convert([
      { name: "id", type: integer },
      { name: "label", type: string },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "id", type: "Integer" },
      { name: "label", type: "String" },
    ])
    expect(warnings).toStrictEqual([])
  })

  it("turns Array(String) into an array field", () => {
    const { definition } = convert([
      { name: "tags", type: { kind: "array", item: string } },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "tags", type: "Array", items: { type: "String" } },
    ])
  })

  it("turns a named Tuple into an object and Array(Tuple) into object items", () => {
    const row: ParsedColumnType = {
      kind: "row",
      fields: [
        { name: "city", type: string },
        { name: "zip", type: integer },
      ],
    }
    const { definition } = convert([
      { name: "address", type: row },
      { name: "stops", type: { kind: "array", item: row } },
    ])
    expect(definition.fields).toStrictEqual([
      {
        name: "address",
        type: "Object",
        fields: [
          { name: "city", type: "String" },
          { name: "zip", type: "Integer" },
        ],
      },
      {
        name: "stops",
        type: "Array",
        items: {
          type: "Object",
          fields: [
            { name: "city", type: "String" },
            { name: "zip", type: "Integer" },
          ],
        },
      },
    ])
  })

  it("keeps the source order of fields, also for integer-like names", () => {
    const { definition } = convert([
      { name: "b", type: string },
      { name: "2", type: string },
      { name: "1", type: string },
    ])
    expect(
      definition.fields.map((field) => field.column ?? field.name)
    ).toStrictEqual(["b", "2", "1"])
  })

  it("turns Map(String, UInt32) into an entries field by default", () => {
    const { definition } = convert([
      {
        name: "counts",
        type: { kind: "map", key: string, value: integer },
      },
    ])
    expect(definition.fields).toStrictEqual([
      {
        name: "counts",
        type: "Array",
        map: true,
        items: {
          type: "Object",
          fields: [
            { name: "key", type: "String" },
            { name: "value", type: "Integer" },
          ],
        },
        options: { mapFormat: "entries" },
      },
    ])
  })

  it("records the chosen map format on every map field", () => {
    const { definition } = convert(
      [
        {
          name: "counts",
          type: { kind: "map", key: string, value: integer },
        },
      ],
      { mapFormat: "object" }
    )
    expect(definition.fields[0]?.options).toStrictEqual({
      mapFormat: "object",
    })
  })

  it("types the value of a map: arrays, objects and maps", () => {
    const { definition, warnings } = convert([
      {
        name: "m",
        type: {
          kind: "map",
          key: string,
          value: {
            kind: "map",
            key: integer,
            value: { kind: "array", item: string },
          },
        },
      },
    ])
    const [field] = definition.fields
    const value = field?.items?.fields?.[1]
    expect(value?.map).toBeTruthy()
    expect(value?.items?.fields?.[0]).toStrictEqual({
      name: "key",
      type: "Integer",
    })
    expect(value?.items?.fields?.[1]).toStrictEqual({
      name: "value",
      type: "Array",
      items: { type: "String" },
    })
    expect(warnings).toStrictEqual([])
  })

  it("generates an unreadable type as String and warns with the column", () => {
    const { definition, warnings } = convert([
      { name: "payload", type: { kind: "unreadable", sourceType: "JSON" } },
      { name: "ok", type: integer },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "payload", type: "String" },
      { name: "ok", type: "Integer" },
    ])
    expect(warnings).toStrictEqual([
      'cannot read the type "JSON" of column "payload"; the field is generated as String.',
    ])
  })

  it("warns about an unreadable nested type with its path", () => {
    const { definition, warnings } = convert([
      {
        name: "row",
        type: {
          kind: "row",
          fields: [
            { name: "x", type: { kind: "unreadable", sourceType: "Variant" } },
          ],
        },
      },
    ])
    expect(definition.fields[0]?.fields).toStrictEqual([
      { name: "x", type: "String" },
    ])
    expect(warnings).toStrictEqual([
      'cannot read the type "Variant" of column "row.x"; the field is generated as String.',
    ])
  })

  it("generates items of an array of arrays as String and warns", () => {
    const { definition, warnings } = convert([
      {
        name: "grid",
        type: { kind: "array", item: { kind: "array", item: string } },
      },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "grid", type: "Array", items: { type: "String" } },
    ])
    expect(warnings).toStrictEqual([
      'column "grid" is an array of arrays; its items are generated as String.',
    ])
  })

  it("generates items of an array of maps as String and warns", () => {
    const { warnings } = convert([
      {
        name: "list",
        type: {
          kind: "array",
          item: { kind: "map", key: string, value: string },
        },
      },
    ])
    expect(warnings).toStrictEqual([
      'column "list" is an array of maps; its items are generated as String.',
    ])
  })

  it("refuses a non-scalar map key in the object form but keeps it as entries", () => {
    const column: ParsedColumn = {
      name: "m",
      type: {
        kind: "map",
        key: { kind: "row", fields: [{ name: "a", type: string }] },
        value: integer,
      },
    }
    const asObject = convert([column], { mapFormat: "object" })
    expect(asObject.definition.fields).toStrictEqual([
      { name: "m", type: "String" },
    ])
    expect(asObject.warnings).toHaveLength(1)
    const asEntries = convert([column], { mapFormat: "entries" })
    expect(asEntries.definition.fields[0]?.map).toBeTruthy()
    expect(asEntries.warnings).toStrictEqual([])
  })
})

const trino = (type: string): ParsedColumnType =>
  trinoTypeMapper.parseColumnType(type)

describe("columnsToDefinition with Trino trees", () => {
  it("converts the same shapes as before for arrays and rows", () => {
    const { definition, warnings } = convert([
      { name: "id", type: trino("bigint") },
      { name: "tags", type: trino("array(varchar)") },
      {
        name: "items",
        type: trino("array(row(sku varchar, price decimal(10, 2)))"),
      },
      { name: "at", type: trino("timestamp(3) with time zone") },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "id", type: "BigInt" },
      { name: "tags", type: "Array", items: { type: "String" } },
      {
        name: "items",
        type: "Array",
        items: {
          type: "Object",
          fields: [
            { name: "sku", type: "String" },
            {
              name: "price",
              type: "Decimal",
              options: { precision: 10, scale: 2 },
            },
          ],
        },
      },
      { name: "at", type: "DateTime" },
    ])
    expect(warnings).toStrictEqual([])
  })

  it("converts a Trino map like a ClickHouse map", () => {
    const { definition } = convert([
      { name: "attrs", type: trino("map(varchar, integer)") },
    ])
    expect(definition.fields[0]).toMatchObject({
      name: "attrs",
      type: "Array",
      map: true,
      options: { mapFormat: "entries" },
    })
  })

  it("generates an unreadable Trino type as String and warns", () => {
    const { definition, warnings } = convert([
      { name: "broken", type: trino("bigint)") },
    ])
    expect(definition.fields).toStrictEqual([
      { name: "broken", type: "String" },
    ])
    expect(warnings).toStrictEqual([
      'cannot read the type "bigint)" of column "broken"; the field is generated as String.',
    ])
  })
})

describe("columnsToDefinition with DuckDB trees", () => {
  it("builds the trees of the DuckDB information_schema types", () => {
    expect(parseDuckDbType("STRUCT(city VARCHAR, zip INTEGER)")).toStrictEqual({
      kind: "row",
      fields: [
        { name: "city", type: string },
        { name: "zip", type: integer },
      ],
    })
    expect(parseDuckDbType("VARCHAR[]")).toStrictEqual({
      kind: "array",
      item: string,
    })
    expect(parseDuckDbType("MAP(VARCHAR, INTEGER)")).toStrictEqual({
      kind: "map",
      key: string,
      value: integer,
    })
  })

  it("builds the trees of the DuckDB scalar types", () => {
    expect(parseDuckDbType("DECIMAL(18,3)")).toStrictEqual({
      kind: "primitive",
      type: "Decimal",
      precision: 18,
      scale: 3,
    })
    expect(parseDuckDbType("HUGEINT")).toStrictEqual(integer)
    expect(parseDuckDbType("TIMESTAMP WITH TIME ZONE")).toStrictEqual({
      kind: "primitive",
      type: "DateTime",
    })
  })

  it("converts the six DuckDB types to a valid definition", () => {
    const types = {
      address: "STRUCT(city VARCHAR, zip INTEGER)",
      tags: "VARCHAR[]",
      counts: "MAP(VARCHAR, INTEGER)",
      price: "DECIMAL(18,3)",
      big: "HUGEINT",
      at: "TIMESTAMP WITH TIME ZONE",
    }
    const { definition, warnings } = convert(
      Object.entries(types).map(([name, type]) => ({
        name,
        type: parseDuckDbType(type),
      }))
    )
    expect(definition.fields.map((field) => field.type)).toStrictEqual([
      "Object",
      "Array",
      "Array",
      "Decimal",
      "Integer",
      "DateTime",
    ])
    expect(definition.fields[3]?.options).toStrictEqual({
      precision: 18,
      scale: 3,
    })
    expect(definition.fields[2]?.map).toBeTruthy()
    expect(warnings).toStrictEqual([])
  })

  it("keeps a struct-keyed DuckDB map as entries and refuses it as object", () => {
    const type = parseDuckDbType("MAP(STRUCT(a VARCHAR), INTEGER)")
    const asEntries = convert([{ name: "m", type }])
    expect(asEntries.definition.fields[0]?.map).toBeTruthy()
    const asObject = convert([{ name: "m", type }], { mapFormat: "object" })
    expect(asObject.definition.fields[0]?.type).toBe("String")
    expect(asObject.warnings).toHaveLength(1)
  })
})
