/* eslint-disable vitest/max-expects */
// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable unicorn/no-useless-undefined
import { existsSync } from "node:fs"
import { readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { endpointJsonSchema } from "@lakeql/endpoint"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EndpointDefinitionFormat } from "@/pipeline/schema"

// Mock the config-registry to avoid env/config dependencies
vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: vi.fn().mockResolvedValue(undefined),
  default: vi.fn(),
}))

// Must import generateEndpoint after mock is set up
const { generateEndpoint } = await import("@/pipeline/generate")

/**
 * Complex endpoint definition exercising all primitive types, nested objects, and arrays.
 */
const complexDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "user_events",
  catalog: "analytics",
  schema: "tracking",
  mutation: {
    loadStrategy: "full_load",
    basePath: "warehouse/analytics/tracking/user_events",
    partitioning: "event_date:year/event_date:month/event_date:day",
  },
  fields: [
    { name: "event_id", type: "String" },
    { name: "timestamp", type: "DateTime" },
    { name: "event_date", type: "Date" },
    { name: "user_count", type: "Integer" },
    { name: "score", type: "Float" },
    { name: "is_active", type: "Boolean" },
    {
      name: "metadata",
      type: "Object",
      fields: [
        { name: "source", type: "String" },
        { name: "priority", type: "Integer" },
        {
          name: "nested_obj",
          type: "Object",
          fields: [
            { name: "deep_field", type: "String" },
            { name: "deep_flag", type: "Boolean" },
          ],
        },
      ],
    },
    {
      name: "tags",
      type: "Array",
      items: { type: "String" },
    },
    {
      name: "dimensions",
      type: "Array",
      items: {
        type: "Object",
        fields: [
          { name: "key", type: "String" },
          { name: "value", type: "Float" },
        ],
      },
    },
  ],
}

/**
 * Endpoint definition with partitioning config (non-full_load strategy).
 */
const partitionedDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "partitioned_events",
  catalog: "analytics",
  schema: "tracking",
  mutation: {
    loadStrategy: "append",
    basePath: "warehouse/analytics/tracking/partitioned_events",
    partitioning: "event_date:year/event_date:month",
  },
  fields: [
    { name: "event_id", type: "String" },
    { name: "event_date", type: "Date" },
  ],
}

/**
 * Endpoint definition with full_load strategy (partitioning should be omitted).
 */
const fullLoadDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "full_load_events",
  catalog: "analytics",
  schema: "tracking",
  mutation: {
    loadStrategy: "full_load",
    basePath: "warehouse/analytics/tracking/full_load_events",
    partitioning: "event_date:year/event_date:month",
  },
  fields: [
    { name: "event_id", type: "String" },
    { name: "event_date", type: "Date" },
  ],
}

/**
 * Endpoint definition with a write-timestamp auto-fill field (v2 replacement
 * for the old `partitioning: true` timestamp mode): a top-level DateTime field
 * carrying `options.autoFill` plus an explicit custom partition string that
 * partitions by its derived time components.
 */
const autoFillPartitionedDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "timestamp_events",
  catalog: "analytics",
  schema: "tracking",
  mutation: {
    loadStrategy: "full_load_append",
    basePath: "warehouse/analytics/tracking/timestamp_events",
    partitioning: "load_timestamp:year/load_timestamp:month",
  },
  fields: [
    { name: "event_id", type: "String" },
    {
      name: "load_timestamp",
      type: "DateTime",
      options: { autoFill: "write_timestamp" },
    },
  ],
}

/**
 * Endpoint definition with a write-timestamp auto-fill field but
 * `partitioning: false` (C10): the field is still populated and its column +
 * companions still exist, but records are written flat (no partition path).
 */
const autoFillUnpartitionedDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "flat_timestamp_events",
  catalog: "analytics",
  schema: "tracking",
  mutation: {
    loadStrategy: "append",
    basePath: "warehouse/analytics/tracking/flat_timestamp_events",
    partitioning: false,
  },
  fields: [
    { name: "event_id", type: "String" },
    {
      name: "load_timestamp",
      type: "DateTime",
      options: { autoFill: "write_timestamp" },
    },
  ],
}

describe("end-to-end generation (integration)", () => {
  let outputDir: string

  beforeEach(() => {
    outputDir = path.join(
      tmpdir(),
      `e2e-gen-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
  })

  afterEach(async () => {
    if (existsSync(outputDir)) {
      await rm(outputDir, { force: true, recursive: true })
    }
  })

  describe("all output files are written correctly", () => {
    it("should generate all expected files and no JSON files for a complex definition", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const expectedFiles = [
        "config.ts",
        "interface.ts",
        "query-schema.ts",
        "mutation-schema.ts",
        "endpoint.ts",
      ]

      for (const fileName of expectedFiles) {
        expect(
          existsSync(path.join(outputDir, fileName)),
          `Expected ${fileName} to exist in output directory`
        ).toBeTruthy()
      }

      for (const fileName of ["json-schema.json", "endpoint.json"]) {
        expect(
          existsSync(path.join(outputDir, fileName)),
          `Expected ${fileName} to be absent from the output directory`
        ).toBeFalsy()
      }
    })
  })

  describe("config.ts exports sourceConfig with correct metadata", () => {
    it("should export sourceConfig with catalog, schema, and tableName", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      // Verify sourceConfig export
      expect(configContent).toContain("sourceConfig")

      // Verify catalog, schema, tableName values are present
      expect(configContent).toContain("analytics")
      expect(configContent).toContain("tracking")
      expect(configContent).toContain("user_events")
    })
  })

  describe("config.ts is discoverable by config-registry globby pattern", () => {
    it("should be located at a path matching schemas/**/config.ts", async () => {
      // Build output dir following the expected convention:
      // schemas/generated/{catalog}/{schema}/{tableName}/
      const registryOutputDir = path.join(
        outputDir,
        "schemas",
        "generated",
        complexDefinition.catalog,
        complexDefinition.schema,
        complexDefinition.tableName
      )

      await generateEndpoint({
        definition: complexDefinition,
        outputDir: registryOutputDir,
        skipRegistry: true,
      })

      // The config.ts is at schemas/generated/analytics/tracking/user_events/config.ts
      // which matches the globby pattern schemas/**/config.ts relative to outputDir
      const configPath = path.join(registryOutputDir, "config.ts")
      expect(existsSync(configPath)).toBeTruthy()

      // Verify the relative path from the parent "schemas" dir matches the globby pattern
      const schemasRoot = path.join(outputDir, "schemas")
      const relativePath = path.relative(schemasRoot, configPath)
      // relativePath should be something like: generated/analytics/tracking/user_events/config.ts
      // which matches **/config.ts
      expect(relativePath).toMatch(/config\.ts$/u)
      expect(relativePath).toContain(path.sep)
    })
  })

  describe("interface.ts contains TypeScript interface declarations", () => {
    it("should contain export interface declarations", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const interfaceContent = await readFile(
        path.join(outputDir, "interface.ts"),
        "utf-8"
      )

      expect(interfaceContent).toContain("export interface")
    })
  })

  describe("query-schema.ts contains builder.queryFields", () => {
    it("should contain builder.queryFields call", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const querySchemaContent = await readFile(
        path.join(outputDir, "query-schema.ts"),
        "utf-8"
      )

      expect(querySchemaContent).toContain("builder.queryFields")
    })
  })

  describe("mutation-schema.ts contains builder.mutationFields and builder.inputType", () => {
    it("should contain builder.mutationFields call", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const mutationSchemaContent = await readFile(
        path.join(outputDir, "mutation-schema.ts"),
        "utf-8"
      )

      expect(mutationSchemaContent).toContain("builder.mutationFields")
    })

    it("should contain builder.inputType declaration", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const mutationSchemaContent = await readFile(
        path.join(outputDir, "mutation-schema.ts"),
        "utf-8"
      )

      expect(mutationSchemaContent).toContain("builder.inputType")
    })
  })

  describe("endpoint.ts holds the definition", () => {
    it("should start with the generated header and call defineEndpoint", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const content = await readFile(
        path.join(outputDir, "endpoint.ts"),
        "utf-8"
      )

      expect(
        content.startsWith("// Generated by lakeql-cli. Do not edit.\n")
      ).toBeTruthy()
      expect(content).toContain(
        'import { defineEndpoint } from "@lakeql/endpoint"'
      )
      expect(content).toContain("export default defineEndpoint(")
    })

    it("should keep nested structure and the partition segments", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const content = await readFile(
        path.join(outputDir, "endpoint.ts"),
        "utf-8"
      )

      for (const name of [
        "user_events",
        "metadata",
        "nested_obj",
        "deep_field",
        "tags",
        "dimensions",
      ]) {
        expect(content).toContain(name)
      }
      expect(content).toContain(
        'partitioning: ["event_date:year", "event_date:month", "event_date:day"]'
      )
    })
  })

  describe("query-schema.ts and mutation-schema.ts derive the schema at load", () => {
    it("should import ./endpoint instead of a JSON Schema file", async () => {
      await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      const contents = await Promise.all(
        ["query-schema.ts", "mutation-schema.ts"].map((fileName) =>
          readFile(path.join(outputDir, fileName), "utf-8")
        )
      )

      for (const content of contents) {
        expect(content).toContain('import definition from "./endpoint"')
        expect(content).toContain("endpointJsonSchema(definition)")
        expect(content).toContain("endpointFieldMap(definition)")
        expect(content).not.toContain("json-schema.json")
        expect(content).not.toContain("transformFields")
        expect(content).not.toContain("dateFields")
      }
    })
  })

  describe("complex definition with all primitive types", () => {
    it("should successfully generate all files without errors", async () => {
      const result = await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      // Verify the result contains all expected files
      expect(result.files).toHaveLength(5)
      expect(result.outputDir).toBe(outputDir)

      // Verify file names in the result
      const fileNames = result.files.map((f) => f.fileName)
      expect(fileNames).toContain("config.ts")
      expect(fileNames).toContain("interface.ts")
      expect(fileNames).toContain("query-schema.ts")
      expect(fileNames).toContain("mutation-schema.ts")
      expect(fileNames).toContain("endpoint.ts")
      expect(fileNames).not.toContain("json-schema.json")
      expect(fileNames).not.toContain("endpoint.json")
    })

    it("should generate non-empty content for all files", async () => {
      const result = await generateEndpoint({
        definition: complexDefinition,
        outputDir,
        skipRegistry: true,
      })

      for (const file of result.files) {
        expect(
          file.content.length,
          `Expected ${file.fileName} to have non-empty content`
        ).toBeGreaterThan(0)
      }
    })
  })

  describe("namePrefix propagates to generated names end to end", () => {
    const prefixDefinition: EndpointDefinitionFormat = {
      version: "2.0",
      tableName: "order_line_items",
      catalog: "analytics",
      schema: "analytics_sales",
      fields: [{ name: "event_id", type: "String" }],
    }

    it("carries the prefixed type name into interface.ts", async () => {
      await generateEndpoint({
        definition: prefixDefinition,
        outputDir,
        skipRegistry: true,
        namePrefix: "trino",
      })

      const interfaceContent = await readFile(
        path.join(outputDir, "interface.ts"),
        "utf-8"
      )

      expect(interfaceContent).toContain("Trino_AnalyticsSales_OrderLineItems")
    })

    it("carries the prefixed query name into query-schema.ts", async () => {
      await generateEndpoint({
        definition: prefixDefinition,
        outputDir,
        skipRegistry: true,
        namePrefix: "trino",
      })

      const querySchemaContent = await readFile(
        path.join(outputDir, "query-schema.ts"),
        "utf-8"
      )

      expect(querySchemaContent).toContain("trinoAnalyticsSalesOrderLineItems")
    })

    it("carries the prefixed query and mutation names into config.ts", async () => {
      await generateEndpoint({
        definition: prefixDefinition,
        outputDir,
        skipRegistry: true,
        namePrefix: "trino",
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      expect(configContent).toContain("trinoAnalyticsSalesOrderLineItems")
      expect(configContent).toContain("createTrinoAnalyticsSalesOrderLineItems")
    })

    it("leaves generated names unprefixed when namePrefix is unset", async () => {
      await generateEndpoint({
        definition: prefixDefinition,
        outputDir,
        skipRegistry: true,
      })

      const interfaceContent = await readFile(
        path.join(outputDir, "interface.ts"),
        "utf-8"
      )

      expect(interfaceContent).toContain("AnalyticsSales_OrderLineItems")
      expect(interfaceContent).not.toContain("Trino_")
    })
  })

  describe("config.ts includes partitioning fields for non-full_load strategies", () => {
    it("should include partitioning in config.ts when loadStrategy is append", async () => {
      await generateEndpoint({
        definition: partitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      expect(configContent).toContain("partitioning")
      expect(configContent).toMatch(
        /partitioning: \[\s*\{ column: "event_date", component: "year" \},\s*\{ column: "event_date", component: "month" \},?\s*\]/u
      )
      expect(configContent).not.toContain("partitioningFormat")
    })

    it("should include the auto-fill partition segments in config.ts", async () => {
      await generateEndpoint({
        definition: autoFillPartitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      expect(configContent).toContain("partitioning")
      expect(configContent).toMatch(
        /\{ column: "load_timestamp", component: "year" \}/u
      )
      expect(configContent).toMatch(
        /\{ column: "load_timestamp", component: "month" \}/u
      )
    })

    it("should NOT include partitioning in config.ts when loadStrategy is full_load", async () => {
      await generateEndpoint({
        definition: fullLoadDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      expect(configContent).not.toContain("partitioning")
    })
  })

  describe("auto-fill field codegen (task 2.6)", () => {
    it("query-schema + interface + derived JSON Schema include the auto-fill field and its companions", async () => {
      await generateEndpoint({
        definition: autoFillPartitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const [querySchema, interfaceContent] = await Promise.all([
        readFile(path.join(outputDir, "query-schema.ts"), "utf-8"),
        readFile(path.join(outputDir, "interface.ts"), "utf-8"),
      ])

      // Query type exposes the primary field + both companions (never excluded).
      for (const name of [
        "load_timestamp",
        "load_timestamp_year",
        "load_timestamp_month",
      ]) {
        expect(querySchema).toContain(name)
        expect(interfaceContent).toContain(name)
      }

      // The JSON Schema derived at load (the DDL source) carries the companions too.
      const jsonSchema = endpointJsonSchema(autoFillPartitionedDefinition)
      expect(jsonSchema.properties?.["load_timestamp"]).toBeDefined()
      expect(jsonSchema.properties?.["load_timestamp_year"]).toStrictEqual({
        type: "integer",
      })
      expect(jsonSchema.properties?.["load_timestamp_month"]).toStrictEqual({
        type: "integer",
      })
    })

    it("mutation input excludes the auto-fill field and its companions", async () => {
      await generateEndpoint({
        definition: autoFillPartitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const mutationSchema = await readFile(
        path.join(outputDir, "mutation-schema.ts"),
        "utf-8"
      )

      // The input type still carries the client-supplied field...
      expect(mutationSchema).toContain("event_id")
      // ...but never the auto-fill field or its derived companions.
      expect(mutationSchema).not.toContain("load_timestamp_year")
      expect(mutationSchema).not.toContain("load_timestamp_month")
      // The bare field name may appear only inside the autoFillFields config
      // entry; assert it is absent from the input type fields block.
      const inputBlock = mutationSchema.slice(
        0,
        mutationSchema.indexOf("mutationFields")
      )
      expect(inputBlock).not.toContain("load_timestamp")
    })

    it("threads autoFillFields into storageConfig", async () => {
      await generateEndpoint({
        definition: autoFillPartitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )

      expect(configContent).toContain("autoFillFields")
      expect(configContent).toContain('"load_timestamp"')
      expect(configContent).toContain('"write_timestamp"')
    })

    it("keeps companions present with partitioning: false (C10 — not gated on partitioning)", async () => {
      await generateEndpoint({
        definition: autoFillUnpartitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const [interfaceContent, configContent] = await Promise.all([
        readFile(path.join(outputDir, "interface.ts"), "utf-8"),
        readFile(path.join(outputDir, "config.ts"), "utf-8"),
      ])

      const jsonSchema = endpointJsonSchema(autoFillUnpartitionedDefinition)
      expect(jsonSchema.properties?.["load_timestamp_year"]).toStrictEqual({
        type: "integer",
      })
      expect(jsonSchema.properties?.["load_timestamp_month"]).toStrictEqual({
        type: "integer",
      })
      expect(interfaceContent).toContain("load_timestamp_year")
      // storageConfig still carries autoFillFields and partitioning: false.
      expect(configContent).toContain("autoFillFields")
      expect(configContent).toContain("partitioning: false")
    })

    it("emits NO auto-fill companions when there is no auto-fill field", async () => {
      await generateEndpoint({
        definition: partitionedDefinition,
        outputDir,
        skipRegistry: true,
      })

      const configContent = await readFile(
        path.join(outputDir, "config.ts"),
        "utf-8"
      )
      const queryContent = await readFile(
        path.join(outputDir, "query-schema.ts"),
        "utf-8"
      )

      const jsonSchema = endpointJsonSchema(partitionedDefinition)
      expect(jsonSchema.properties?.["event_date_year"]).toBeUndefined()
      expect(jsonSchema.properties?.["event_date_month"]).toBeUndefined()
      expect(queryContent).not.toContain("event_date_year")
      expect(configContent).not.toContain("autoFillFields")
    })
  })
})
