import type { ColumnTypeNode, ScalarColumnType } from "@lakeql/datasource"
import type { JsonSchema } from "@lakeql/parquet"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Serializer } from "../src/serializer/types"
import type { StorageOperations } from "../src/storage-operations"
import type { TableManager } from "../src/table-manager/types"
import {
  executeWritePipeline,
  generateCustomPartitionPath,
} from "../src/write-pipeline"
import { partitionSegments } from "./support/segments"

/**
 * Golden baseline of the storage layout as of 1.x: partition directory names
 * and the column types handed to the table manager. The 2.0 refactor must keep
 * every value below, except where a case is marked as an expected difference.
 */

/** Removes the random file name so a path can be compared. */
function directory(path: string): string {
  return path.slice(0, path.lastIndexOf("/"))
}

function partitionDirectory(
  format: string,
  record: Record<string, unknown>
): string {
  return directory(
    generateCustomPartitionPath(record, partitionSegments(format))
  )
}

describe("partition directories (1.x baseline)", () => {
  const record = {
    event_date: "2026-03-04T05:06:07.000Z",
    customer_id: 42,
    "Region Code": "EU",
  }

  it.each([
    ["customer_id", "customer_id=42"],
    ["event_date:year", "year=2026"],
    [
      "event_date:year/event_date:month/event_date:day",
      "year=2026/month=03/day=04",
    ],
    [
      "customer_id/event_date:year/event_date:month",
      "customer_id=42/year=2026/month=03",
    ],
    [
      "event_date:hour/event_date:minute/event_date:second",
      "hour=05/minute=06/second=07",
    ],
    // Expected difference to 1.x: the directory name is the column in lower
    // case, as Hive writes it. Trino lists the partition column as
    // "region code" and does not match "Region Code=EU" (minitrino: 0 rows).
    ["Region Code/event_date:year", "region code=EU/year=2026"],
    // The value keeps its case; only the column name is lower-cased.
    ["Region Code", "region code=EU"],
  ])("%s -> %s", (format, expected) => {
    expect(partitionDirectory(format, record)).toBe(expected)
  })
})

/** A scalar column type node. */
function scalar(name: ScalarColumnType): ColumnTypeNode {
  return { kind: "scalar", name }
}
describe("DDL column types and order (1.x baseline)", () => {
  const recreateTable = vi.fn<TableManager["recreateTable"]>()
  const storage: StorageOperations = {
    upload: vi.fn<StorageOperations["upload"]>().mockResolvedValue(),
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

  beforeEach(() => {
    recreateTable.mockReset()
    recreateTable.mockResolvedValue()
  })

  async function columnsFor(schema: JsonSchema) {
    await executeWritePipeline({
      records: [{}],
      jsonSchema: schema,
      config: {
        loadStrategy: "full_load",
        basePath: "warehouse/order_line_items",
        table: {
          catalog: "hive",
          schema: "analytics_sales",
          tableName: "order_line_items",
        },
        storage,
        tableManager,
        serializer,
      },
    })
    return recreateTable.mock.calls[0]?.[0].columns
  }

  it("renders scalars, nested rows and arrays in schema key order", async () => {
    const columns = await columnsFor({
      type: "object",
      properties: {
        order_id: { type: "integer" },
        amount: { type: "number" },
        active: { type: "boolean" },
        event_time: { type: "string", format: "date-time" },
        order_date: { type: "string", format: "date" },
        tags: { type: "array", items: { type: "string" } },
        shipping: {
          type: "object",
          properties: { city: { type: "string" }, zip: { type: "integer" } },
        },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sku_code: { type: "string" },
              qty: { type: "integer" },
            },
          },
        },
      },
    })

    expect(columns).toStrictEqual([
      { name: "order_id", type: scalar("BIGINT") },
      { name: "amount", type: scalar("DOUBLE") },
      { name: "active", type: scalar("BOOLEAN") },
      { name: "event_time", type: scalar("TIMESTAMP(3)") },
      { name: "order_date", type: scalar("VARCHAR") },
      { name: "tags", type: { kind: "array", item: scalar("VARCHAR") } },
      {
        name: "shipping",
        type: {
          kind: "row",
          fields: [
            { name: "city", type: scalar("VARCHAR") },
            { name: "zip", type: scalar("BIGINT") },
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
              { name: "sku_code", type: scalar("VARCHAR") },
              { name: "qty", type: scalar("BIGINT") },
            ],
          },
        },
      },
    ])
  })

  it("keeps nested field names as plain data in the row node", async () => {
    const columns = await columnsFor({
      type: "object",
      properties: {
        shipping: {
          type: "object",
          properties: { "Street Name": { type: "string" } },
        },
      },
    })

    expect(columns).toStrictEqual([
      {
        name: "shipping",
        type: {
          kind: "row",
          fields: [{ name: "Street Name", type: scalar("VARCHAR") }],
        },
      },
    ])
  })

  it("keeps integer-like column names first in JavaScript key order", async () => {
    const columns = await columnsFor({
      type: "object",
      properties: {
        order_id: { type: "integer" },
        "2023": { type: "number" },
      },
    })

    expect(columns?.map((c) => c.name)).toStrictEqual(["2023", "order_id"])
  })
})
