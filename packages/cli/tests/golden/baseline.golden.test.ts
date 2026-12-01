// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/max-expects
// The mocked modules are not dependencies of this package, so they cannot be dynamic imports.
// oxlint-disable vitest/prefer-import-in-mock
import path from "node:path"

import type { JSONType } from "@lakeql/column-parser"
import type { PrimitiveType, TypeMapper } from "@lakeql/datasource"
import { endpointFieldMap, endpointJsonSchema } from "@lakeql/endpoint"
import type { EndpointFieldNode } from "@lakeql/endpoint"
import { afterAll, describe, expect, it, vi } from "vitest"

import { columnsToDefinition } from "@/pipeline/columns-to-definition"
import type { EndpointDefinitionFormat } from "@/pipeline/schema"
import { serializeDeterministic } from "@/pipeline/serialize"

import { captureReadInput, generateAndLoad } from "../support/generated-surface"
import type { GeneratedEndpoint } from "../support/generated-surface"

/**
 * Golden baseline of today's generated output, recorded before the 2.0
 * refactor. It guards the storage layout (JSON Schema content and key order),
 * the API names (GraphQL type and field names, interface members, query and
 * mutation names, the API name to column mapping) and the order of generated
 * fields. Each fixture writes two snapshot files into `__golden__`:
 *
 * - `<fixture>.json-schema.golden`: the generated `json-schema.json`, byte for byte.
 * - `<fixture>.surface.golden`: names and field order as the generated code
 *   registers them.
 *
 * The 2.0 phases compare against these files. The two cases listed under
 * "expected differences" are the only deliberate changes: an integer-like
 * column moves to its definition position (FR4.1) and a custom name with edge
 * underscores is no longer rewritten (D9).
 *
 * Update the snapshots only on purpose (`vitest -u`) and review the diff.
 */

vi.mock("@lakeql/api/builder", async () => {
  const { apiBuilderModule } = await import("../support/recording-builder")
  return apiBuilderModule
})

vi.mock("@lakeql/api/helpers", async () => {
  const { apiHelpersModule } = await import("../support/recording-builder")
  return apiHelpersModule
})

vi.mock("@lakeql/query-builder", async () => {
  const { queryBuilderModule } = await import("../support/recording-builder")
  return queryBuilderModule
})

vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: vi.fn().mockResolvedValue(undefined),
  default: vi.fn(),
}))

const goldenDir = path.join(import.meta.dirname, "__golden__")
const ROOT = "AnalyticsSales_OrderLineItems"

/** Minimal mapper in the style of the Trino adapter's. */
const typeMapper: TypeMapper = {
  toPrimitiveType: (engineType: string): PrimitiveType => {
    switch (engineType.toLowerCase().replaceAll(/\(.*\)/gu, "")) {
      case "integer":
      case "bigint": {
        return "Integer"
      }
      case "double":
      case "float":
      case "decimal": {
        return "Float"
      }
      case "boolean": {
        return "Boolean"
      }
      case "timestamp": {
        return "DateTime"
      }
      case "date": {
        return "Date"
      }
      default: {
        return "String"
      }
    }
  },
  toEngineType: (primitiveType: PrimitiveType): string => primitiveType,
}

/** A table as `pull` sees it: raw column names, nothing renamed or validated. */
function pulled(
  parsedColumns: Record<string, JSONType>
): EndpointDefinitionFormat {
  return columnsToDefinition({
    tableName: "order_line_items",
    catalog: "hive",
    schema: "analytics_sales",
    parsedColumns,
    typeMapper,
  })
}

const insertMutation: EndpointDefinitionFormat["mutation"] = {
  loadStrategy: "append",
  writeMethod: "insert",
  partitioning: false,
}

function custom(
  fields: EndpointDefinitionFormat["fields"],
  mutation: EndpointDefinitionFormat["mutation"]
): EndpointDefinitionFormat {
  return {
    version: "2.0",
    tableName: "order_line_items",
    catalog: "hive",
    schema: "analytics_sales",
    fields,
    mutation,
  }
}

const fixtures = {
  "pulled-mixed": pulled({
    order_id: "bigint",
    "Order-Line": "varchar",
    "Order Date": "date",
    "Event Time": "timestamp(3)",
    amount: "double",
    active: "boolean",
    _id: "varchar",
    value_: "varchar",
    order__line: "varchar",
    "1abc": "varchar",
    Größe: "varchar",
    "Price (EUR)": "double",
    tags: ["varchar"],
    shipping: {
      "Street--Name(x)": "varchar",
      city: "varchar",
      "Postal-Code": "integer",
    },
    items: [{ "Sku Code": "varchar", quantity: "bigint" }],
  }),
  // Expected difference: the integer-like columns move to their definition
  // position in 2.0 (FR4.1).
  "pulled-integer-like": pulled({
    order_id: "bigint",
    "2023": "double",
    status: "varchar",
    "2024": "double",
  }),
  "custom-nested": custom(
    [
      {
        name: "order_id",
        type: "Integer",
        options: { required: true, validations: [{ type: "min", value: 1 }] },
      },
      { name: "status", type: "String", options: { required: false } },
      { name: "amount", type: "Float", options: { required: true } },
      { name: "active", type: "Boolean" },
      { name: "order_date", type: "Date" },
      {
        name: "created_at",
        type: "DateTime",
        options: { autoFill: "write_timestamp" },
      },
      { name: "internal_note", type: "String", options: { readOnly: true } },
      {
        name: "shipping",
        type: "Object",
        fields: [
          { name: "street", type: "String", options: { required: true } },
          { name: "city", type: "String", options: { required: false } },
          {
            name: "geo",
            type: "Object",
            fields: [
              { name: "lat", type: "Float" },
              { name: "lon", type: "Float" },
            ],
          },
        ],
      },
      {
        name: "items",
        type: "Array",
        items: {
          type: "Object",
          fields: [
            { name: "sku_code", type: "String" },
            { name: "quantity", type: "Integer" },
            { name: "discount", type: "Float", options: { required: false } },
          ],
        },
      },
      { name: "tags", type: "Array", items: { type: "String" } },
      { name: "scores", type: "Array", items: { type: "Integer" } },
    ],
    {
      loadStrategy: "full_load_append",
      basePath: "warehouse/order_line_items",
      partitioning: "created_at:year/created_at:month",
    }
  ),
  // Expected difference: today `_id`, `value_` and `order__line` are exposed as
  // `id`, `value` and `order_line`; in 2.0 the API name is exactly `name` (D9).
  "custom-underscore-names": custom(
    [
      { name: "_id", type: "String", options: { required: true } },
      { name: "value_", type: "Integer" },
      { name: "order__line", type: "String" },
    ],
    insertMutation
  ),
  "custom-equal-nested-names": custom(
    [
      {
        name: "address",
        type: "Object",
        fields: [{ name: "street", type: "String" }],
      },
      {
        name: "shipping",
        type: "Object",
        fields: [
          {
            name: "address",
            type: "Object",
            fields: [{ name: "zip", type: "String" }],
          },
        ],
      },
    ],
    insertMutation
  ),
} satisfies Record<string, EndpointDefinitionFormat>

type FixtureName = keyof typeof fixtures

const generated = new Map<FixtureName, GeneratedEndpoint>()

async function load(name: FixtureName): Promise<GeneratedEndpoint> {
  const existing = generated.get(name)
  if (existing) {
    return existing
  }
  const endpoint = await generateAndLoad(fixtures[name], import.meta.dirname)
  generated.set(name, endpoint)
  return endpoint
}

/**
 * Flat `API name -> column` pairs of transformed fields, as the generated read
 * code hands them to the strategy (`transformFields` in 1.x). Phase 3 derives
 * the same pairs from the field map.
 */
async function transformedPairs(endpoint: GeneratedEndpoint) {
  const input = await captureReadInput(endpoint, [])
  return Object.entries(
    input.transformFields as Record<string, string>
  ).toSorted(([a], [b]) => a.localeCompare(b))
}

function fieldNames(endpoint: GeneratedEndpoint, type: string): string[] {
  return (endpoint.types[type]?.fields ?? []).map(([name]) => name)
}

describe("golden baseline of generated output", () => {
  afterAll(async () => {
    await Promise.all([...generated.values()].map((e) => e.dispose()))
  })

  it.each(Object.keys(fixtures) as FixtureName[])(
    "%s: JSON Schema content and key order",
    async (name) => {
      const endpoint = await load(name)

      await expect(endpoint.files.get("json-schema.json")).toMatchFileSnapshot(
        path.join(goldenDir, `${name}.json-schema.golden`)
      )
    }
  )

  it.each(Object.keys(fixtures) as FixtureName[])(
    "%s: API names and generated field order",
    async (name) => {
      const endpoint = await load(name)
      const surface = {
        names: endpoint.names,
        types: endpoint.types,
        duplicateTypes: endpoint.duplicateTypes,
        interfaces: endpoint.interfaces,
        transformedColumns: await transformedPairs(endpoint),
      }

      await expect(`${JSON.stringify(surface, null, 2)}\n`).toMatchFileSnapshot(
        path.join(goldenDir, `${name}.surface.golden`)
      )
    }
  )
})

/** The columns of a JSON Schema level as a tree: `column -> children`. */
function schemaColumnTree(schema: Record<string, unknown>): unknown {
  const properties = schema["properties"] as
    | Record<string, Record<string, unknown>>
    | undefined
  if (properties === undefined) {
    return undefined
  }
  return Object.fromEntries(
    Object.entries(properties)
      .map(([column, property]) => [
        column,
        schemaColumnTree(
          property["type"] === "array"
            ? (property["items"] as Record<string, unknown>)
            : property
        ),
      ])
      .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
  )
}

/** The columns of a field-map level as the same tree. */
function mapColumnTree(nodes: readonly EndpointFieldNode[]): unknown {
  return Object.fromEntries(
    nodes
      .map((node) => [
        node.column,
        node.children === undefined ? undefined : mapColumnTree(node.children),
      ])
      .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
  )
}

describe("phase 2: endpointJsonSchema equals the baseline", () => {
  it.each(Object.keys(fixtures) as FixtureName[])(
    "%s: serialized schema equals the recorded json-schema.json",
    async (name) => {
      await expect(
        serializeDeterministic(endpointJsonSchema(fixtures[name]))
      ).toMatchFileSnapshot(path.join(goldenDir, `${name}.json-schema.golden`))
    }
  )

  it.each(Object.keys(fixtures) as FixtureName[])(
    "%s: field map and JSON Schema hold the same columns at every level",
    (name) => {
      expect(mapColumnTree(endpointFieldMap(fixtures[name]))).toStrictEqual(
        schemaColumnTree(
          endpointJsonSchema(fixtures[name]) as Record<string, unknown>
        )
      )
    }
  )
})

describe("expected differences in 2.0", () => {
  it("records today's order of integer-like columns (first)", async () => {
    const endpoint = await load("pulled-integer-like")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "_2023",
      "_2024",
      "order_id",
      "status",
    ])
  })

  it.fails("2.0 keeps integer-like columns at their definition position", async () => {
    const endpoint = await load("pulled-integer-like")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "order_id",
      "_2023",
      "status",
      "_2024",
    ])
    expect(fieldNames(endpoint, `${ROOT}FilterInput`)).toStrictEqual([
      "order_id",
      "_2023",
      "status",
      "_2024",
      "and",
      "or",
    ])
  })

  it("records today's rewritten names for custom names with edge underscores", async () => {
    const endpoint = await load("custom-underscore-names")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "id",
      "value",
      "order_line",
    ])
  })

  it.fails("2.0 exposes a custom name exactly as written", async () => {
    const endpoint = await load("custom-underscore-names")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "_id",
      "value_",
      "order__line",
    ])
  })
})
