// oxlint-disable vitest/require-mock-type-parameters
// oxlint-disable unicorn/no-useless-undefined
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EndpointDefinitionFormat } from "@/pipeline/schema"

// Mock the config-registry to avoid env/config dependencies
vi.mock(import("@/commands/create-registry"), () => ({
  runConfigRegistryGeneration: vi.fn().mockResolvedValue(undefined),
  default: vi.fn(),
}))

const { generateEndpoint } = await import("@/pipeline/generate")

/**
 * Stand-ins for the GraphQL runtime packages: typechecking the generated files
 * needs only the shape of their exports, not the real Pothos types. The
 * packages the generated code really depends on for its data, `@lakeql/endpoint`
 * (through `./endpoint`) and `zod`, resolve to the real packages because the
 * generated folder lives below this package.
 */
const runtimeStubs = `declare module "@lakeql/api/builder" {
  export const builder: {
    objectRef<T = unknown>(name: string): any
    inputRef<T = unknown>(name: string): any
    enumType(name: string, options: unknown): any
    inputType(name: string, options: unknown): any
    queryFields(fn: (t: any) => Record<string, unknown>): void
    mutationFields(fn: (t: any) => Record<string, unknown>): void
  }
  export const PageInfo: any
  export const Paging: any
  export const SortDirection: any
  export const StringFieldComparison: any
  export const IntFieldComparison: any
  export const FloatFieldComparison: any
  export const BooleanFieldComparison: any
  export const DateFieldComparison: any
  export const DateTimeFieldComparison: any
  export const IDFieldComparison: any
}
declare module "@lakeql/api/types" {
  export interface ConnectionInterface<T> {
    nodes: T[]
    totalCount: number
  }
}
declare module "@lakeql/api/helpers" {
  export function handleErrorResponse(error: unknown): never
}
declare module "@lakeql/query-builder" {
  export function getSelectFields<T>(options: unknown): (keyof T)[]
}
`

const fields: EndpointDefinitionFormat["fields"] = [
  { name: "id", type: "String" },
  { name: "event_date", type: "Date" },
  {
    name: "load_timestamp",
    type: "DateTime",
    options: { autoFill: "write_timestamp" },
  },
]

function definition(
  mutation: EndpointDefinitionFormat["mutation"],
  withAutoFill = false
): EndpointDefinitionFormat {
  return {
    version: "2.0",
    tableName: "events",
    catalog: "analytics",
    schema: "tracking",
    fields: withAutoFill ? fields : fields.slice(0, 2),
    mutation,
  }
}

/** Columns that differ from their names at every level, with validations. */
const withColumns: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  mutation: {
    loadStrategy: "append",
    basePath: "warehouse/order_line_items",
    partitioning: "order_date:year/region",
  },
  fields: [
    {
      name: "order_line",
      column: "Order-Line",
      type: "String",
      options: { required: true, validations: [{ type: "min", value: 1 }] },
    },
    { name: "region", column: "Region Code", type: "String" },
    { name: "order_date", column: "Order-Date", type: "DateTime" },
    {
      name: "shipping",
      type: "Object",
      options: { required: false },
      fields: [
        {
          name: "street_name",
          column: "Street-Name",
          type: "String",
          options: { validations: [{ type: "email" }] },
        },
      ],
    },
    {
      name: "items",
      type: "Array",
      options: { required: false },
      items: {
        type: "Object",
        fields: [
          { name: "sku_code", column: "Sku Code", type: "String" },
          { name: "quantity", type: "Integer" },
        ],
      },
    },
    {
      name: "loaded_at",
      column: "Loaded-At",
      type: "DateTime",
      options: { autoFill: "write_timestamp" },
    },
  ],
}

const cases: [string, EndpointDefinitionFormat][] = [
  [
    "storage append with a partition string and an auto-fill field",
    definition(
      {
        loadStrategy: "append",
        basePath: "warehouse/events",
        partitioning: "event_date:year/event_date:month",
      },
      true
    ),
  ],
  [
    "storage full_load with a partition string",
    definition({
      loadStrategy: "full_load",
      basePath: "warehouse/events",
      partitioning: "event_date:year",
    }),
  ],
  [
    "insert with partitioning false",
    definition({
      loadStrategy: "append",
      writeMethod: "insert",
      partitioning: false,
    }),
  ],
  [
    "insert without partitioning",
    definition({ loadStrategy: "append", writeMethod: "insert" }),
  ],
  ["columns, nested fields, validations and auto-fill", withColumns],
  [
    "query only",
    {
      version: "2.0",
      tableName: "events",
      catalog: "analytics",
      schema: "tracking",
      fields,
    },
  ],
]

describe("generated output typechecks", () => {
  let dir: string

  beforeEach(async () => {
    // Below this package so `@lakeql/endpoint` and `zod` resolve like they do
    // in an app that depends on them.
    dir = await mkdtemp(path.join(import.meta.dirname, ".generated-typecheck-"))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it.each(cases)(
    "%s",
    async (_name, def) => {
      const outputDir = path.join(dir, "endpoint")
      const { files } = await generateEndpoint({
        definition: def,
        outputDir,
        skipRegistry: true,
      })
      const stubDir = path.join(dir, "stubs")
      await mkdir(stubDir, { recursive: true })
      await writeFile(path.join(stubDir, "runtime.d.ts"), runtimeStubs)

      const written = await readdir(outputDir)
      const program = ts.createProgram({
        rootNames: [
          path.join(stubDir, "runtime.d.ts"),
          ...written.map((fileName) => path.join(outputDir, fileName)),
        ],
        options: {
          noEmit: true,
          strict: true,
          // The stubbed builder leaves resolver parameters contextually untyped.
          noImplicitAny: false,
          skipLibCheck: true,
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          esModuleInterop: true,
          types: [],
        },
      })
      // The stubs leave `context` untyped, so `context.getReadStrategy(...).read<T>()`
      // is an untyped call with a type argument (TS2347), and the generated
      // `@ts-expect-error` comments cover Pothos typing gaps the stubs do not
      // have (TS2578, unused directive). Both are artifacts of the stubs.
      const diagnostics = ts
        .getPreEmitDiagnostics(program)
        .filter((d) => d.code !== 2347 && d.code !== 2578)
        .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"))
      expect(diagnostics).toStrictEqual([])

      // The folder holds TypeScript only.
      expect(written.toSorted()).toStrictEqual(
        written.filter((fileName) => fileName.endsWith(".ts")).toSorted()
      )

      // The resolver references exactly the storageConfig keys config.ts emits.
      const config =
        files.find((f) => f.fileName === "config.ts")?.content ?? ""
      const mutation = files.find(
        (f) => f.fileName === "mutation-schema.ts"
      )?.content
      if (mutation === undefined) {
        return
      }
      const storageBlock = config.slice(
        config.indexOf("export const storageConfig")
      )
      for (const key of ["basePath", "partitioning", "autoFillFields"]) {
        expect(mutation.includes(`storageConfig.${key}`)).toBe(
          new RegExp(`^\\s+${key}:`, "mu").test(storageBlock)
        )
      }
      expect(mutation).toContain("storageConfig.writeMethod")
    },
    60_000
  )
})
