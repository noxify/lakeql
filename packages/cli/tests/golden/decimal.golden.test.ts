// oxlint-disable vitest/require-mock-type-parameters
// The mocked modules are not dependencies of this package, so they cannot be dynamic imports.
// oxlint-disable vitest/prefer-import-in-mock
import path from "node:path"

import { clickhouseTypeMapper } from "@lakeql/adapter-clickhouse"
import { fabricTypeMapper } from "@lakeql/adapter-fabric"
import { trinoTypeMapper } from "@lakeql/adapter-trino"
import type { TypeMapper } from "@lakeql/datasource"
import { endpointJsonSchema } from "@lakeql/endpoint"
import { afterAll, describe, expect, it, vi } from "vitest"

import { columnsToDefinition } from "@/pipeline/columns-to-definition"
import { serializeDeterministic } from "@/pipeline/serialize"

import { generateAndLoad } from "../support/generated-surface"
import type { GeneratedEndpoint } from "../support/generated-surface"
/**
 * Golden files for the generated endpoint of fixed-point decimal columns:
 * what `pull` writes (definition and JSON Schema) and what the generator
 * registers (GraphQL types, filter types, interface members). One file per
 * source. Update the files only on purpose (`vitest -u`) and review the diff.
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
interface Source {
  mapper: TypeMapper
  /** Column name and engine type text. */
  columns: [string, string][]
}
const sources: Record<string, Source> = {
  "decimal-trino": {
    mapper: trinoTypeMapper,
    columns: [
      ["price", "decimal(10, 2)"],
      ["total", "decimal(38, 0)"],
    ],
  },
  "decimal-fabric": {
    mapper: fabricTypeMapper,
    columns: [
      ["price", "decimal(18,2)"],
      ["cash", "money"],
    ],
  },
  "decimal-clickhouse": {
    mapper: clickhouseTypeMapper,
    columns: [
      ["a_price", "Decimal(10, 2)"],
      ["b_rate", "Decimal64(4)"],
      ["c_wide", "Decimal256(10)"],
      ["d_nullable", "Nullable(Decimal(10, 2))"],
      ["e_list", "Array(Decimal(10, 2))"],
      ["f_map", "Map(String, Decimal(10, 2))"],
    ],
  },
}
const generated: GeneratedEndpoint[] = []
describe("golden files of decimal columns", () => {
  afterAll(async () => {
    await Promise.all(generated.map((endpoint) => endpoint.dispose()))
  })

  it.each(Object.keys(sources))(
    "%s: pulled definition and surface",
    async (name) => {
      const source = sources[name] as Source
      const definition = columnsToDefinition({
        tableName: "events",
        catalog: "hive",
        schema: "analytics",
        columns: source.columns.map(([column, type]) => ({
          name: column,
          type: source.mapper.parseColumnType(type),
        })),
      })
      const endpoint = await generateAndLoad(definition, import.meta.dirname)
      generated.push(endpoint)
      const surface = {
        definition: definition.fields,
        jsonSchema: JSON.parse(
          serializeDeterministic(endpointJsonSchema(definition))
        ),
        types: endpoint.types,
        interfaces: endpoint.interfaces,
        interfaceFile: endpoint.files.get("interface.ts"),
      }
      await expect(`${JSON.stringify(surface, null, 2)}\n`).toMatchFileSnapshot(
        path.join(goldenDir, `${name}.golden`)
      )
    }
  )
})
