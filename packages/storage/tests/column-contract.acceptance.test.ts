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

/**
 * Acceptance tests for the LakeQL 2.0 storage contract, written against
 * today's code. The records and the JSON Schema are keyed by the real columns
 * (the generated resolver maps API names before it calls the strategy).
 * Tests are marked `it.fails` until the phase that delivers them; that phase
 * removes the marker. The 2.0 inputs (`partitioning` as structured segments,
 * `ColumnTypeNode` column types) do not exist in the 1.x types yet.
 */

const schema: JsonSchema = {
  type: "object",
  properties: {
    "Event Time": { type: "string", format: "date-time" },
    "Region Code": { type: "string" },
    shipping: {
      type: "object",
      properties: { "Street Name": { type: "string" } },
    },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: { "Sku Code": { type: "string" } },
      },
    },
  },
}

const upload = vi.fn<StorageOperations["upload"]>()
const recreateTable = vi.fn<TableManager["recreateTable"]>()

const storage: StorageOperations = {
  upload,
  deletePrefix: vi.fn<StorageOperations["deletePrefix"]>(),
  listPrefix: vi.fn<StorageOperations["listPrefix"]>().mockResolvedValue([]),
  deleteKeys: vi.fn<StorageOperations["deleteKeys"]>(),
}

const tableManager: TableManager = {
  createTable: vi.fn<TableManager["createTable"]>(),
  dropTable: vi.fn<TableManager["dropTable"]>(),
  recreateTable,
  recreateTablePair: vi.fn<TableManager["recreateTablePair"]>(),
  buildExternalLocation: (path: string) => `s3a://bucket/${path}`,
}

const serializer: Serializer = {
  serialize: async () => ({
    buffer: new Uint8Array([1]),
    extension: "parquet",
    contentType: "application/vnd.apache.parquet",
  }),
}

/** Runs an append write; `partitioning` is untyped because 2.0 changes its shape. */
async function write(
  records: Record<string, unknown>[],
  partitioning: unknown
): Promise<void> {
  const config = {
    loadStrategy: "append",
    basePath: "warehouse/order_line_items",
    partitioning,
    table: {
      catalog: "hive",
      schema: "analytics_sales",
      tableName: "order_line_items",
    },
    storage,
    tableManager,
    serializer,
  } as WritePipelineInput["config"]
  await executeWritePipeline({ records, jsonSchema: schema, config })
}

function createdColumns(): ManagedTableDefinition["columns"] | undefined {
  return recreateTable.mock.calls[0]?.[0].columns
}

describe("column contract of the storage write path", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    upload.mockResolvedValue()
    recreateTable.mockResolvedValue()
  })

  describe("structured partitioning on transformed columns", () => {
    const records = [
      {
        "Event Time": "2026-03-04T05:06:07.000Z",
        "Region Code": "EU",
      },
    ]

    it.fails("writes column=value directories from structured segments", async () => {
      await write(records, [
        { column: "Event Time", component: "year" },
        { column: "Region Code" },
      ])

      const paths = upload.mock.calls.map((call) => call[1])
      expect(paths).toHaveLength(1)
      expect(paths[0]).toMatch(
        /^warehouse\/order_line_items\/all\.parquet\/year=2026\/Region Code=EU\/[\da-f-]+\.parquet$/u
      )
    })

    it.fails("fails before any upload when a segment column is missing from a record", async () => {
      await expect(
        write(
          [{ "Event Time": "2026-03-04T05:06:07.000Z" }],
          [
            { column: "Event Time", component: "year" },
            { column: "Region Code" },
          ]
        )
      ).rejects.toThrow(/Region Code/u)
      expect(upload).not.toHaveBeenCalled()
    })
  })

  describe("column type tree for DDL", () => {
    it.fails("builds a ColumnTypeNode tree with TIMESTAMP(3) for DateTime and the real column names", async () => {
      await write([], false)

      expect(createdColumns()).toStrictEqual([
        {
          name: "Event Time",
          type: { kind: "scalar", name: "TIMESTAMP(3)" },
        },
        { name: "Region Code", type: { kind: "scalar", name: "VARCHAR" } },
        {
          name: "shipping",
          type: {
            kind: "row",
            fields: [
              {
                name: "Street Name",
                type: { kind: "scalar", name: "VARCHAR" },
              },
            ],
          },
        },
        {
          name: "items",
          type: {
            kind: "array",
            item: {
              kind: "row",
              fields: [
                { name: "Sku Code", type: { kind: "scalar", name: "VARCHAR" } },
              ],
            },
          },
        },
      ])
    })
  })
})
