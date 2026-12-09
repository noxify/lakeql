/**
 * The table definition the write pipeline hands to the table manager for a
 * partitioned write. The files land in `<name>=<value>` directories, so the
 * table must declare matching partition columns, or Trino reads no rows
 * (found live on minitrino: the table had `region` as a data column, no
 * `partitioned_by`, and `SELECT` returned 0 rows).
 */
import type { JsonSchema } from "@lakeql/parquet"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Serializer } from "../src/serializer/types"
import type { StorageOperations } from "../src/storage-operations"
import type {
  ManagedTableDefinition,
  TableManager,
} from "../src/table-manager/types"
import { executeWritePipeline } from "../src/write-pipeline"
import type { WritePipelineInput } from "../src/write-pipeline"
import { partitionSegments } from "./support/segments"

const upload = vi.fn<StorageOperations["upload"]>()
const storage: StorageOperations = {
  upload,
  deletePrefix: vi.fn<StorageOperations["deletePrefix"]>(),
  listPrefix: vi.fn<StorageOperations["listPrefix"]>(),
  deleteKeys: vi.fn<StorageOperations["deleteKeys"]>(),
}
const serializer: Serializer = {
  serialize: vi.fn<Serializer["serialize"]>(),
}
const recreateTable = vi.fn<TableManager["recreateTable"]>()
const recreateTablePair = vi.fn<TableManager["recreateTablePair"]>()
const tableManager: TableManager = {
  createTable: vi.fn<TableManager["createTable"]>(),
  dropTable: vi.fn<TableManager["dropTable"]>(),
  recreateTable,
  recreateTablePair,
  buildExternalLocation: (path) => `s3a://bucket/${path}`,
}

const schema: JsonSchema = {
  type: "object",
  properties: {
    name: { type: "string" },
    customer_id: { type: "integer" },
    event_date: { type: "string", format: "date" },
  },
  required: ["name", "customer_id", "event_date"],
}
const records = [
  { name: "Alice", customer_id: 42, event_date: "2024-06-15" },
  { name: "Bob", customer_id: 99, event_date: "2024-07-01" },
]

const varchar = { kind: "scalar", name: "VARCHAR" } as const
const bigint = { kind: "scalar", name: "BIGINT" } as const

function input(
  config: Partial<WritePipelineInput["config"]>,
  overrides: Partial<WritePipelineInput> = {}
): WritePipelineInput {
  return {
    records,
    jsonSchema: schema,
    config: {
      basePath: "warehouse/users",
      table: { catalog: "hive", schema: "analytics", tableName: "users" },
      storage,
      tableManager,
      serializer,
      ...config,
    },
    ...overrides,
  }
}

function names(definition: ManagedTableDefinition | undefined): string[] {
  return (definition?.columns ?? []).map((c) => c.name)
}

describe("table definition of a partitioned write", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(serializer.serialize).mockResolvedValue({
      buffer: new Uint8Array([1]),
      extension: "parquet",
      contentType: "application/vnd.apache.parquet",
    })
    upload.mockResolvedValue()
    vi.mocked(storage.listPrefix).mockResolvedValue([])
    vi.mocked(storage.deleteKeys).mockResolvedValue()
    recreateTable.mockResolvedValue()
    recreateTablePair.mockResolvedValue()
  })

  it("append declares the segments as partition columns, in directory order", async () => {
    await executeWritePipeline(
      input({
        loadStrategy: "append",
        partitioning: partitionSegments(
          "customer_id/event_date:year/event_date:month"
        ),
      })
    )

    const definition = recreateTable.mock.calls[0]?.[0]
    expect(definition?.partitionColumns).toStrictEqual([
      { name: "customer_id", type: bigint },
      { name: "year", type: varchar },
      { name: "month", type: varchar },
    ])
    // A raw segment's column comes from the directory, so it is not also a
    // data column. A date field stays a data column next to its components.
    expect(names(definition)).toStrictEqual(["name", "event_date"])
  })

  it("full_load_append partitions only the _all table", async () => {
    await executeWritePipeline(
      input({
        loadStrategy: "full_load_append",
        partitioning: partitionSegments("customer_id"),
      })
    )

    const [latest, all] = recreateTablePair.mock.calls[0] ?? []
    expect(latest?.partitionColumns ?? []).toStrictEqual([])
    expect(names(latest)).toStrictEqual(["name", "customer_id", "event_date"])
    expect(all?.partitionColumns).toStrictEqual([
      { name: "customer_id", type: bigint },
    ])
    expect(names(all)).toStrictEqual(["name", "event_date"])
  })

  it("an unpartitioned append declares no partition columns", async () => {
    await executeWritePipeline(
      input({ loadStrategy: "append", partitioning: false })
    )

    const definition = recreateTable.mock.calls[0]?.[0]
    expect(definition?.partitionColumns ?? []).toStrictEqual([])
    expect(names(definition)).toStrictEqual([
      "name",
      "customer_id",
      "event_date",
    ])
  })

  it.each([
    [
      "two segments that write the same directory name",
      "event_date:year/other_date:year",
      { other_date: { type: "string", format: "date" } },
      /partition directory "year" is used by more than one segment/u,
    ],
    [
      "a date component named like a data column",
      "event_date:year",
      { Year: { type: "integer" } },
      /partition directory "year" has the name of the column "Year"/u,
    ],
    [
      "a raw segment and a component with the same name",
      "year/event_date:year",
      { year: { type: "integer" } },
      /partition directory "year" is used by more than one segment/u,
    ],
  ] as const)(
    "rejects %s before anything is uploaded",
    async (_name, layout, extra, message) => {
      const extended: JsonSchema = {
        ...schema,
        properties: { ...schema.properties, ...extra },
      }
      const withExtra = records.map((r) => ({
        ...r,
        other_date: "2024-01-01",
        Year: 2024,
        year: 2024,
      }))

      await expect(
        executeWritePipeline(
          input(
            { loadStrategy: "append", partitioning: partitionSegments(layout) },
            { jsonSchema: extended, records: withExtra }
          )
        )
      ).rejects.toThrow(message)
      expect(upload).not.toHaveBeenCalled()
      expect(recreateTable).not.toHaveBeenCalled()
    }
  )
})
