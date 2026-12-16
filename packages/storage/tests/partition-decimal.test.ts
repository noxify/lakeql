import { DecimalValue } from "@lakeql/datasource"
import type { JsonSchema } from "@lakeql/parquet"
import { beforeEach, describe, expect, it, vi } from "vitest"

import type { Serializer } from "../src/serializer/types"
import type { StorageOperations } from "../src/storage-operations"
import type {
  ManagedTableDefinition,
  TableManager,
} from "../src/table-manager/types"
import {
  PartitionFieldError,
  executeWritePipeline,
  generateCustomPartitionPath,
  groupRecordsByCustomPartition,
  partitionedTableColumns,
} from "../src/write-pipeline"
import type {
  PartitionColumnTypes,
  WritePipelineInput,
} from "../src/write-pipeline"
import { partitionSegments } from "./support/segments"

const price = { kind: "decimal", precision: 10, scale: 2 } as const
const columns: PartitionColumnTypes = [{ name: "price", type: price }]
const segments = partitionSegments("price")
/** The first error thrown by `run`, or `undefined`. */
function thrown(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}
describe("partition paths without column types (as before)", () => {
  it("keeps existing calls working", () => {
    const path = generateCustomPartitionPath({ price: "12.5" }, segments)
    expect(path).toMatch(/^price=12\.5\/[\da-f-]+\.parquet$/u)
    const groups = groupRecordsByCustomPartition(
      [{ price: 1 }, { price: 1 }, { price: 2 }],
      segments
    )
    expect([...groups.keys()].map((key) => key.split("/")[0])).toStrictEqual([
      "price=1",
      "price=2",
    ])
  })

  it("still rejects a DecimalValue as invalid_value", () => {
    const record = { price: DecimalValue.parse("12.50") }
    for (const run of [
      () => generateCustomPartitionPath(record, segments),
      () => groupRecordsByCustomPartition([record], segments),
    ]) {
      const error = thrown(run)
      expect(error).toBeInstanceOf(PartitionFieldError)
      expect((error as PartitionFieldError).reason).toBe("invalid_value")
    }
  })
})
describe("partition paths with a decimal column", () => {
  it.each([
    [DecimalValue.parse("12.50"), "price=12.50"],
    [DecimalValue.parse("12.5"), "price=12.50"],
    ["12.5", "price=12.50"],
    ["12", "price=12.00"],
    [12n, "price=12.00"],
    ["-0.05", "price=-0.05"],
    ["0", "price=0.00"],
  ])("pads %s to the scale: %s", (value, directory) => {
    const path = generateCustomPartitionPath(
      { price: value },
      segments,
      0,
      "parquet",
      columns
    )
    expect(path.split("/")[0]).toBe(directory)
  })

  it("puts the DecimalValue and the string of one value in one directory", () => {
    const groups = groupRecordsByCustomPartition(
      [
        { price: DecimalValue.parse("12.5") },
        { price: "12.50" },
        { price: "1.00" },
      ],
      segments,
      "parquet",
      columns
    )
    const directories = [...groups.keys()].map((key) => key.split("/")[0])
    expect(directories).toStrictEqual(["price=12.50", "price=1.00"])
    expect([...groups.values()].map((group) => group.length)).toStrictEqual([
      2, 1,
    ])
  })

  it.each([
    ["too many fraction digits", "1.505"],
    ["too many integer digits", "123456789"],
    ["text that is no decimal", "abc"],
    ["a number", 12.5],
  ])("rejects %s as invalid_value, without the value", (_name, value) => {
    const error = thrown(() =>
      groupRecordsByCustomPartition(
        [{ price: value }],
        segments,
        "parquet",
        columns
      )
    )
    expect(error).toBeInstanceOf(PartitionFieldError)
    expect((error as PartitionFieldError).reason).toBe("invalid_value")
    expect((error as PartitionFieldError).fieldName).toBe("price")
    expect((error as Error).message).not.toContain(String(value))
  })

  it("rejects null and a missing field as before", () => {
    expect(
      (
        thrown(() =>
          groupRecordsByCustomPartition(
            [{ price: null }],
            segments,
            "parquet",
            columns
          )
        ) as PartitionFieldError
      ).reason
    ).toBe("null")
    expect(
      (
        thrown(() =>
          groupRecordsByCustomPartition([{}], segments, "parquet", columns)
        ) as PartitionFieldError
      ).reason
    ).toBe("missing")
  })

  it("escapes nothing in a plain decimal and keeps the column lower case", () => {
    const upper: PartitionColumnTypes = [{ name: "Price", type: price }]
    const path = generateCustomPartitionPath(
      { Price: "1.5" },
      partitionSegments("Price"),
      0,
      "parquet",
      upper
    )
    expect(path.split("/")[0]).toBe("price=1.50")
  })
})
describe(partitionedTableColumns, () => {
  it("accepts a decimal column as a partition column and keeps its type", () => {
    const result = partitionedTableColumns(
      [
        { name: "name", type: { kind: "scalar", name: "VARCHAR" } },
        { name: "price", type: price },
      ],
      segments
    )
    expect(result.partitionColumns).toStrictEqual([
      { name: "price", type: price },
    ])
    expect(result.columns.map((column) => column.name)).toStrictEqual(["name"])
  })

  it("still rejects an array column", () => {
    expect(() =>
      partitionedTableColumns(
        [
          {
            name: "price",
            type: { kind: "array", item: price },
          },
        ],
        segments
      )
    ).toThrow(/scalar or decimal type, not array/u)
  })
})
describe("a write partitioned by a decimal column", () => {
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
  const tableManager: TableManager = {
    createTable: vi.fn<TableManager["createTable"]>(),
    dropTable: vi.fn<TableManager["dropTable"]>(),
    recreateTable,
    recreateTablePair: vi.fn<TableManager["recreateTablePair"]>(),
    buildExternalLocation: (path) => `s3a://bucket/${path}`,
  }
  const schema: JsonSchema = {
    type: "object",
    properties: {
      name: { type: "string" },
      price: { type: "string", format: "decimal", precision: 10, scale: 2 },
    },
    required: ["name", "price"],
  }
  const input = (records: Record<string, unknown>[]): WritePipelineInput => ({
    records,
    jsonSchema: schema,
    config: {
      loadStrategy: "append",
      basePath: "warehouse/items",
      table: { catalog: "hive", schema: "analytics", tableName: "items" },
      storage,
      tableManager,
      serializer,
      partitioning: segments,
    },
  })
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(serializer.serialize).mockResolvedValue({
      buffer: new Uint8Array([1]),
      extension: "parquet",
      contentType: "application/vnd.apache.parquet",
    })
    upload.mockResolvedValue()
    recreateTable.mockResolvedValue()
  })

  it("writes the padded directory and declares the DECIMAL partition column", async () => {
    await executeWritePipeline(
      input([
        { name: "a", price: DecimalValue.parse("12.5") },
        { name: "b", price: "12.50" },
      ])
    )
    const keys = upload.mock.calls.map((call) => call[1])
    expect(keys).toHaveLength(1)
    expect(keys[0]).toContain("/price=12.50/")
    const definition = recreateTable.mock.calls[0]?.[0] as
      | ManagedTableDefinition
      | undefined
    expect(definition?.partitionColumns).toStrictEqual([
      { name: "price", type: price },
    ])
  })

  it("fails before any upload when a value has too many fraction digits", async () => {
    await expect(
      executeWritePipeline(input([{ name: "a", price: "1.505" }]))
    ).rejects.toThrow(/Partition field "price"/u)
    expect(upload).not.toHaveBeenCalled()
  })
})
