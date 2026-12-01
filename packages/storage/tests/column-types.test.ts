import type { JsonSchema } from "@lakeql/parquet"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Serializer } from "../src/serializer/types"
import type { StorageOperations } from "../src/storage-operations"
import type { TableManager } from "../src/table-manager/types"
import {
  executeWritePipeline,
  jsonSchemaToColumns,
} from "../src/write-pipeline"

describe(jsonSchemaToColumns, () => {
  it("returns no columns for a schema without properties", () => {
    expect(jsonSchemaToColumns({ type: "object" })).toStrictEqual([])
  })

  it("maps the closed scalar set, nullable unions and untyped fields", () => {
    const columns = jsonSchemaToColumns({
      type: "object",
      properties: {
        a: { type: ["string", "null"] },
        b: { type: "string", format: "date-time" },
        c: { type: "integer" },
        d: { type: "number" },
        e: { type: "boolean" },
        f: {},
        g: { type: "object" },
        h: { type: "array" },
      },
    })
    expect(columns).toStrictEqual([
      { name: "a", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "b", type: { kind: "scalar", name: "TIMESTAMP(3)" } },
      { name: "c", type: { kind: "scalar", name: "BIGINT" } },
      { name: "d", type: { kind: "scalar", name: "DOUBLE" } },
      { name: "e", type: { kind: "scalar", name: "BOOLEAN" } },
      { name: "f", type: { kind: "scalar", name: "VARCHAR" } },
      { name: "g", type: { kind: "scalar", name: "VARCHAR" } },
      {
        name: "h",
        type: { kind: "array", item: { kind: "scalar", name: "VARCHAR" } },
      },
    ])
  })

  it("keeps nested names verbatim as data, including injection attempts", () => {
    const hostile = 'x" VARCHAR); DROP TABLE t; -- /* '
    const columns = jsonSchemaToColumns({
      type: "object",
      properties: {
        outer: {
          type: "object",
          properties: {
            [hostile]: { type: "string" },
            "a b": { type: "array", items: { type: "integer" } },
          },
        },
      },
    })
    expect(columns).toStrictEqual([
      {
        name: "outer",
        type: {
          kind: "row",
          fields: [
            { name: hostile, type: { kind: "scalar", name: "VARCHAR" } },
            {
              name: "a b",
              type: {
                kind: "array",
                item: { kind: "scalar", name: "BIGINT" },
              },
            },
          ],
        },
      },
    ])
  })
})

describe("absent keys stay absent through the pipeline", () => {
  const serialize = vi.fn<Serializer["serialize"]>()
  const storage: StorageOperations = {
    upload: vi.fn<StorageOperations["upload"]>().mockResolvedValue(),
    deletePrefix: vi.fn<StorageOperations["deletePrefix"]>(),
    listPrefix: vi.fn<StorageOperations["listPrefix"]>().mockResolvedValue([]),
    deleteKeys: vi.fn<StorageOperations["deleteKeys"]>(),
  }
  const tableManager: TableManager = {
    createTable: vi.fn<TableManager["createTable"]>(),
    dropTable: vi.fn<TableManager["dropTable"]>(),
    recreateTable: vi.fn<TableManager["recreateTable"]>().mockResolvedValue(),
    recreateTablePair: vi.fn<TableManager["recreateTablePair"]>(),
    buildExternalLocation: (path: string) => `s3a://bucket/${path}`,
  }
  const schema: JsonSchema = {
    type: "object",
    properties: {
      "Order Id": { type: "integer" },
      "Optional Note": { type: "string" },
    },
  }

  beforeEach(() => {
    serialize.mockReset()
    serialize.mockResolvedValue({
      buffer: new Uint8Array([1]),
      extension: "parquet",
    })
  })

  it("hands records without optional keys to the serializer unchanged", async () => {
    const records = [{ "Order Id": 1 }, { "Order Id": 2, "Optional Note": "x" }]
    await executeWritePipeline({
      records,
      jsonSchema: schema,
      config: {
        loadStrategy: "append",
        basePath: "warehouse/orders",
        table: { catalog: "hive", schema: "sales", tableName: "orders" },
        storage,
        tableManager,
        serializer: { serialize },
      },
    })
    const serialized = serialize.mock.calls[0]?.[0] ?? []
    expect(serialized).toStrictEqual(records)
    expect("Optional Note" in (serialized[0] ?? {})).toBeFalsy()
  })

  it("adds only the auto-fill columns, never the other absent keys", async () => {
    await executeWritePipeline({
      records: [{ "Order Id": 1 }],
      jsonSchema: schema,
      config: {
        loadStrategy: "append",
        basePath: "warehouse/orders",
        table: { catalog: "hive", schema: "sales", tableName: "orders" },
        storage,
        tableManager,
        serializer: { serialize },
        autoFillFields: [{ name: "Written At", kind: "write_timestamp" }],
      },
    })
    const record = serialize.mock.calls[0]?.[0][0] ?? {}
    expect(Object.keys(record).toSorted()).toStrictEqual([
      "Order Id",
      "Written At",
      "Written At_month",
      "Written At_year",
    ])
  })
})
