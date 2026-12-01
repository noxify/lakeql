// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable vitest/max-expects
// The mocked modules are not dependencies of this package, so they cannot be dynamic imports.
// oxlint-disable vitest/prefer-import-in-mock
import { readFile } from "node:fs/promises"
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
 * Golden comparison of the generated output against the 1.x baseline recorded
 * before the 2.0 refactor. It guards the storage layout (JSON Schema content
 * and key order), the API names (GraphQL type and field names, interface
 * members, query and mutation names, the API name to column mapping) and the
 * order of generated fields. Each fixture has two files in `__golden__`:
 *
 * - `<fixture>.json-schema.golden`: the former `json-schema.json`, byte for
 *   byte. 2.0 derives the schema at load; `endpointJsonSchema` must still
 *   serialize to exactly these bytes.
 * - `<fixture>.surface.golden`: names and field order as the generated code
 *   registers them.
 *
 * The generated surface equals the baseline byte for byte, except for one
 * fixture: a custom name with edge underscores is no longer rewritten (D9), so
 * `custom-underscore-names` equals the baseline after renaming those names.
 * An integer-like column keeps its definition position (FR4.1): `pull` builds
 * its definition from an object, which already lists integer-like columns
 * first, so the pulled surface is unchanged; a custom definition in array
 * order shows the difference.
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

/** A table as `pull` produces it: sanitized names, raw columns. */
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
  // `pull` builds the definition from an object, which lists integer-like
  // columns first; the generated surface keeps that order.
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
  // Expected difference: 1.x exposed `_id`, `value_` and `order__line` as `id`,
  // `value` and `order_line`; in 2.0 the API name is exactly `name` (D9).
  "custom-underscore-names": custom(
    [
      { name: "_id", type: "String", options: { required: true } },
      { name: "value_", type: "Integer" },
      { name: "order__line", type: "String" },
    ],
    insertMutation
  ),
  // Not part of the 1.x baseline: a definition in array order shows that an
  // integer-like column keeps its definition position (FR4.1).
  "custom-integer-like": custom(
    [
      { name: "order_id", type: "Integer" },
      { name: "_2023", column: "2023", type: "Float" },
      { name: "status", type: "String" },
      { name: "_2024", column: "2024", type: "Float" },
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
 * Flat `API name -> column` pairs of renamed fields at every level, as the
 * generated read code hands them to the strategy inside the field map.
 */
async function transformedPairs(endpoint: GeneratedEndpoint) {
  const input = await captureReadInput(endpoint, [])
  const pairs = new Map<string, string>()
  const walk = (nodes: readonly EndpointFieldNode[]) => {
    for (const node of nodes) {
      if (node.name !== node.column) {
        pairs.set(node.name, node.column)
      }
      walk(node.children ?? [])
    }
  }
  walk(input.fields as EndpointFieldNode[])
  return [...pairs.entries()].toSorted(([a], [b]) => a.localeCompare(b))
}

async function surfaceOf(endpoint: GeneratedEndpoint) {
  return {
    names: endpoint.names,
    types: endpoint.types,
    duplicateTypes: endpoint.duplicateTypes,
    interfaces: endpoint.interfaces,
    transformedColumns: await transformedPairs(endpoint),
  }
}

/** Replaces every string equal to a key of `rename` with its value. */
function renameStrings(
  value: unknown,
  rename: Record<string, string>
): unknown {
  if (typeof value === "string") {
    return rename[value] ?? value
  }
  if (Array.isArray(value)) {
    return value.map((item) => renameStrings(item, rename))
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        rename[key] ?? key,
        renameStrings(item, rename),
      ])
    )
  }
  return value
}

function fieldNames(endpoint: GeneratedEndpoint, type: string): string[] {
  return (endpoint.types[type]?.fields ?? []).map(([name]) => name)
}

/** Fixtures whose generated surface equals the 1.x baseline byte for byte. */
const baselineFixtures = [
  "pulled-mixed",
  "pulled-integer-like",
] as const satisfies FixtureName[]

/** A generated type as the surface records it. */
interface SurfaceType {
  kind: string
  fields: [string, string][]
}

/**
 * The expected differences of the nested fixtures in 2.0, applied to the 1.x
 * baseline before the comparison:
 *
 * - `rename`: nested models below the first level are named by path
 *   (`<Root>_Shipping_Geo`); 1.x named every nested model after the root
 *   (`<Root>_Geo`), so equally named objects at different levels shared one
 *   model and one of them lost its fields.
 * - `types` / `interfaces`: types whose content differs, as 2.0 generates
 *   them. Nested input fields follow `options.required` at their own level;
 *   1.x made every nested input field required.
 */
const nestedDifferences2: Partial<
  Record<
    FixtureName,
    {
      rename?: Record<string, string>
      types: Record<string, SurfaceType>
      interfaces?: Record<string, string[]>
    }
  >
> = {
  "custom-nested": {
    rename: {
      [`${ROOT}_Geo`]: `${ROOT}_Shipping_Geo`,
      [`${ROOT}_GeoInput`]: `${ROOT}_Shipping_GeoInput`,
      [`${ROOT}_GeoInterface`]: `${ROOT}_Shipping_GeoInterface`,
    },
    types: {
      [`${ROOT}_ShippingInput`]: {
        kind: "input",
        fields: [
          ["street", "string!"],
          ["city", "string"],
          ["geo", `${ROOT}_Shipping_GeoInput`],
        ],
      },
      [`${ROOT}_Shipping_GeoInput`]: {
        kind: "input",
        fields: [
          ["lat", "float"],
          ["lon", "float"],
        ],
      },
      [`${ROOT}_ItemsInput`]: {
        kind: "input",
        fields: [
          ["sku_code", "string"],
          ["quantity", "int"],
          ["discount", "float"],
        ],
      },
    },
  },
  "custom-equal-nested-names": {
    // 1.x: `<Root>_Address` held only `zip` (from `shipping.address`), so the
    // root `address.street` was neither readable nor writable.
    types: {
      [`${ROOT}_Address`]: { kind: "object", fields: [["street", "String"]] },
      [`${ROOT}_AddressInput`]: {
        kind: "input",
        fields: [["street", "string"]],
      },
      [`${ROOT}_Shipping`]: {
        kind: "object",
        fields: [["address", `${ROOT}_Shipping_Address`]],
      },
      [`${ROOT}_ShippingInput`]: {
        kind: "input",
        fields: [["address", `${ROOT}_Shipping_AddressInput`]],
      },
      [`${ROOT}_Shipping_Address`]: {
        kind: "object",
        fields: [["zip", "String"]],
      },
      [`${ROOT}_Shipping_AddressInput`]: {
        kind: "input",
        fields: [["zip", "string"]],
      },
    },
    interfaces: {
      [`${ROOT}_AddressInterface`]: ["street"],
      [`${ROOT}_Shipping_AddressInterface`]: ["zip"],
    },
  },
}

const baselineFixtureNames = Object.keys(fixtures).filter(
  (name) => name !== "custom-integer-like"
) as FixtureName[]

describe("golden comparison of generated output", () => {
  afterAll(async () => {
    await Promise.all([...generated.values()].map((e) => e.dispose()))
  })

  it.each(Object.keys(fixtures) as FixtureName[])(
    "%s: the folder holds endpoint.ts and no JSON files",
    async (name) => {
      const endpoint = await load(name)
      expect([...endpoint.files.keys()]).toContain("endpoint.ts")
      expect(endpoint.files.has("json-schema.json")).toBeFalsy()
      expect(endpoint.files.has("endpoint.json")).toBeFalsy()
      expect(endpoint.files.get("endpoint.ts")).toMatch(
        /^\/\/ Generated by lakeql-cli\. Do not edit\.\n/u
      )
    }
  )

  it.each(baselineFixtures)(
    "%s: API names and generated field order equal the baseline",
    async (name) => {
      const endpoint = await load(name)
      await expect(
        `${JSON.stringify(await surfaceOf(endpoint), null, 2)}\n`
      ).toMatchFileSnapshot(path.join(goldenDir, `${name}.surface.golden`))
    }
  )

  it.each(Object.keys(nestedDifferences2) as FixtureName[])(
    "%s: equals the baseline except the documented nested-type differences",
    async (name) => {
      const surface = await surfaceOf(await load(name))
      const recorded = JSON.parse(
        await readFile(path.join(goldenDir, `${name}.surface.golden`), "utf-8")
      ) as Awaited<ReturnType<typeof surfaceOf>>
      const difference = nestedDifferences2[name]
      const baseline = renameStrings(
        recorded,
        difference?.rename ?? {}
      ) as typeof recorded

      for (const [type, expected] of Object.entries(difference?.types ?? {})) {
        expect(surface.types[type]).toStrictEqual(expected)
        baseline.types[type] = expected as (typeof baseline.types)[string]
      }
      for (const [type, expected] of Object.entries(
        difference?.interfaces ?? {}
      )) {
        expect(surface.interfaces[type]).toStrictEqual(expected)
        baseline.interfaces[type] =
          expected as (typeof baseline.interfaces)[string]
      }

      expect(structuredClone(surface)).toStrictEqual(baseline)
    }
  )

  it("custom-underscore-names: equals the baseline after the D9 rename", async () => {
    const endpoint = await load("custom-underscore-names")
    const baseline = JSON.parse(
      await readFile(
        path.join(goldenDir, "custom-underscore-names.surface.golden"),
        "utf-8"
      )
    ) as Record<string, unknown>
    const { transformedColumns: baselinePairs, ...baselineSurface } = baseline
    const { transformedColumns, ...surface } = await surfaceOf(endpoint)

    // 1.x rewrote these names and mapped them back through transformFields.
    expect(baselinePairs).toStrictEqual([
      ["id", "_id"],
      ["order_line", "order__line"],
      ["value", "value_"],
    ])
    const renamed = renameStrings(baselineSurface, {
      id: "_id",
      order_line: "order__line",
      value: "value_",
    }) as typeof surface

    // 1.x looked the required flag up by API name in a map keyed by column, so
    // a renamed field was always required. 2.0 looks it up by name: only
    // `_id` has `options.required`.
    const input = renamed.types[`${ROOT}Input`]
    expect(input?.fields).toStrictEqual([
      ["_id", "string!"],
      ["value_", "int!"],
      ["order__line", "string!"],
    ])
    renamed.types[`${ROOT}Input`] = {
      ...input,
      fields: [
        ["_id", "string!"],
        ["value_", "int"],
        ["order__line", "string"],
      ],
    } as (typeof renamed.types)[string]

    expect(renamed).toStrictEqual(structuredClone(surface))
    // 2.0 needs no mapping: name and column are the same.
    expect(transformedColumns).toStrictEqual([])
  })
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

describe("endpointJsonSchema equals the baseline", () => {
  it.each(baselineFixtureNames)(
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
  it("keeps integer-like columns at their definition position", async () => {
    const endpoint = await load("custom-integer-like")
    const order = ["order_id", "_2023", "status", "_2024"]

    expect(fieldNames(endpoint, ROOT)).toStrictEqual(order)
    expect(fieldNames(endpoint, `${ROOT}FilterInput`)).toStrictEqual([
      ...order,
      "and",
      "or",
    ])
    expect(endpoint.interfaces[`${ROOT}Interface`]).toStrictEqual(order)
  })

  it("keeps the 1.x order of integer-like columns for a pulled table", async () => {
    // `columnsToDefinition` iterates an object, which lists "2023" and "2024"
    // first; the definition position of a pulled field is that order.
    const endpoint = await load("pulled-integer-like")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "_2023",
      "_2024",
      "order_id",
      "status",
    ])
  })

  it("exposes a custom name exactly as written", async () => {
    const endpoint = await load("custom-underscore-names")

    expect(fieldNames(endpoint, ROOT)).toStrictEqual([
      "_id",
      "value_",
      "order__line",
    ])
  })
})
