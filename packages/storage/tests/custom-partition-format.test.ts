import { DataSourceValidationError } from "@lakeql/datasource"
import { describe, expect, vi, it } from "vitest"

import { partitionSegments } from "./support/segments"

// oxlint-disable vitest/prefer-import-in-mock -- vi.mock factories use inline definitions per project convention

// Mock crypto.randomUUID for deterministic partition paths
vi.mock("node:crypto", async () => ({
  default: {
    randomUUID: () => "test-uuid-1234",
  },
}))

// oxlint-disable-next-line import/first -- vi.mock must precede imports per vitest design
import {
  generateCustomPartitionPath,
  groupRecordsByCustomPartition,
  resolvePartitioningConfig,
  PartitionFieldError,
} from "../src/write-pipeline"

describe("partitionSegments test helper", () => {
  it("parses composite format: customer_id/event_date:year/event_date:month", () => {
    const segments = partitionSegments(
      "customer_id/event_date:year/event_date:month"
    )
    expect(segments).toHaveLength(3)
    expect(segments[0]).toStrictEqual({ column: "customer_id" })
    expect(segments[1]).toStrictEqual({
      column: "event_date",
      component: "year",
    })
    expect(segments[2]).toStrictEqual({
      column: "event_date",
      component: "month",
    })
  })

  it("parses date-only format: event_date:year/event_date:month/event_date:day", () => {
    const segments = partitionSegments(
      "event_date:year/event_date:month/event_date:day"
    )
    expect(segments).toHaveLength(3)
    expect(segments[0]).toStrictEqual({
      column: "event_date",
      component: "year",
    })
    expect(segments[1]).toStrictEqual({
      column: "event_date",
      component: "month",
    })
    expect(segments[2]).toStrictEqual({
      column: "event_date",
      component: "day",
    })
  })

  it("parses single plain field: region", () => {
    const segments = partitionSegments("region")
    expect(segments).toHaveLength(1)
    expect(segments[0]).toStrictEqual({ column: "region" })
  })

  it("parses format with hour/minute/second components", () => {
    const segments = partitionSegments(
      "ts:year/ts:month/ts:day/ts:hour/ts:minute/ts:second"
    )
    expect(segments).toHaveLength(6)
    expect(segments[3]).toStrictEqual({ column: "ts", component: "hour" })
    expect(segments[4]).toStrictEqual({ column: "ts", component: "minute" })
    expect(segments[5]).toStrictEqual({ column: "ts", component: "second" })
  })

  it("parses mixed plain and date segments", () => {
    const segments = partitionSegments("region/event_date:year")
    expect(segments).toHaveLength(2)
    expect(segments[0]).toStrictEqual({ column: "region" })
    expect(segments[1]).toStrictEqual({
      column: "event_date",
      component: "year",
    })
  })
})

describe(generateCustomPartitionPath, () => {
  it("extracts string field value correctly", () => {
    const segments = partitionSegments("customer_id")
    const path = generateCustomPartitionPath(
      { customer_id: "acme-corp", value: 100 },
      segments
    )
    expect(path).toBe("customer_id=acme-corp/test-uuid-1234.parquet")
  })

  it("extracts integer field value and stringifies correctly", () => {
    const segments = partitionSegments("customer_id")
    const path = generateCustomPartitionPath(
      { customer_id: 42, name: "Alice" },
      segments
    )
    expect(path).toBe("customer_id=42/test-uuid-1234.parquet")
  })

  it("extracts date component year from ISO date", () => {
    const segments = partitionSegments("event_date:year")
    const path = generateCustomPartitionPath(
      { event_date: "2024-06-15T10:30:00Z" },
      segments
    )
    expect(path).toBe("year=2024/test-uuid-1234.parquet")
  })

  it("extracts date component month, zero-padded", () => {
    const segments = partitionSegments("event_date:month")
    const path = generateCustomPartitionPath(
      { event_date: "2024-06-15" },
      segments
    )
    expect(path).toBe("month=06/test-uuid-1234.parquet")
  })

  it("extracts date component day, zero-padded", () => {
    const segments = partitionSegments("event_date:day")
    const path = generateCustomPartitionPath(
      { event_date: "2024-06-05" },
      segments
    )
    expect(path).toBe("day=05/test-uuid-1234.parquet")
  })

  it("extracts hour, minute, second components", () => {
    const segments = partitionSegments("ts:hour/ts:minute/ts:second")
    const path = generateCustomPartitionPath(
      { ts: "2024-06-15T08:03:07Z" },
      segments
    )
    expect(path).toBe("hour=08/minute=03/second=07/test-uuid-1234.parquet")
  })

  it("generates composite path with multiple segments", () => {
    const segments = partitionSegments(
      "customer_id/event_date:year/event_date:month"
    )
    const path = generateCustomPartitionPath(
      { customer_id: 42, event_date: "2024-06-15" },
      segments
    )
    expect(path).toBe(
      "customer_id=42/year=2024/month=06/test-uuid-1234.parquet"
    )
  })

  it("throws PartitionFieldError when field is missing", () => {
    const segments = partitionSegments("customer_id")
    expect(() =>
      generateCustomPartitionPath({ name: "Alice" }, segments, 3)
    ).toThrow(PartitionFieldError)
  })

  it("includes correct metadata for missing field error", () => {
    const segments = partitionSegments("customer_id")

    let caught: PartitionFieldError | undefined
    try {
      generateCustomPartitionPath({ name: "Alice" }, segments, 3)
    } catch (error) {
      caught = error as PartitionFieldError
    }

    expect(caught).toBeInstanceOf(PartitionFieldError)
    expect(caught?.fieldName).toBe("customer_id")
    expect(caught?.reason).toBe("missing")
    expect(caught?.recordIndex).toBe(3)
  })

  it("is a DataSourceValidationError with the column as field", () => {
    // Invalid caller input: the API sends it as a 400 with the column.
    const segments = partitionSegments("customer_id")
    let caught: PartitionFieldError | undefined
    try {
      generateCustomPartitionPath({ name: "Alice" }, segments, 3)
    } catch (error) {
      caught = error as PartitionFieldError
    }
    expect(caught).toBeInstanceOf(DataSourceValidationError)
    expect(caught?.field).toBe("customer_id")
  })

  it("throws PartitionFieldError when field is null", () => {
    const segments = partitionSegments("customer_id")
    expect(() =>
      generateCustomPartitionPath({ customer_id: null }, segments, 0)
    ).toThrow(PartitionFieldError)
  })

  it("includes correct metadata for null field error", () => {
    const segments = partitionSegments("customer_id")

    let caught: PartitionFieldError | undefined
    try {
      generateCustomPartitionPath({ customer_id: null }, segments, 0)
    } catch (error) {
      caught = error as PartitionFieldError
    }

    expect(caught).toBeInstanceOf(PartitionFieldError)
    expect(caught?.fieldName).toBe("customer_id")
    expect(caught?.reason).toBe("null")
  })

  it("throws PartitionFieldError with invalid_date for date segment with bad value", () => {
    const segments = partitionSegments("event_date:year")
    expect(() =>
      generateCustomPartitionPath({ event_date: "not-a-date" }, segments, 1)
    ).toThrow(PartitionFieldError)
  })

  it("includes correct metadata for invalid_date error", () => {
    const segments = partitionSegments("event_date:year")

    let caught: PartitionFieldError | undefined
    try {
      generateCustomPartitionPath({ event_date: "not-a-date" }, segments, 1)
    } catch (error) {
      caught = error as PartitionFieldError
    }

    expect(caught).toBeInstanceOf(PartitionFieldError)
    expect(caught?.fieldName).toBe("event_date")
    expect(caught?.reason).toBe("invalid_date")
    expect(caught?.value).toBe("not-a-date")
    expect(caught?.recordIndex).toBe(1)
  })
})

describe(groupRecordsByCustomPartition, () => {
  it("groups records correctly by composite key", () => {
    const segments = partitionSegments(
      "customer_id/event_date:year/event_date:month"
    )
    const records = [
      { customer_id: 42, event_date: "2024-06-15", value: 100 },
      { customer_id: 42, event_date: "2024-06-20", value: 200 },
      { customer_id: 99, event_date: "2024-06-15", value: 300 },
    ]

    const groups = groupRecordsByCustomPartition(records, segments)

    // customer_id=42 + year=2024 + month=06 → same group
    // customer_id=99 + year=2024 + month=06 → different group
    expect(groups.size).toBe(2)

    const key42 = "customer_id=42/year=2024/month=06/test-uuid-1234.parquet"
    const key99 = "customer_id=99/year=2024/month=06/test-uuid-1234.parquet"

    expect(groups.get(key42)).toStrictEqual([
      { customer_id: 42, event_date: "2024-06-15", value: 100 },
      { customer_id: 42, event_date: "2024-06-20", value: 200 },
    ])
    expect(groups.get(key99)).toStrictEqual([
      { customer_id: 99, event_date: "2024-06-15", value: 300 },
    ])
  })

  it("multiple groups produce multiple entries", () => {
    const segments = partitionSegments("region/event_date:year")
    const records = [
      { region: "us-east", event_date: "2024-06-15" },
      { region: "us-west", event_date: "2024-06-15" },
      { region: "us-east", event_date: "2023-01-01" },
    ]

    const groups = groupRecordsByCustomPartition(records, segments)

    // 3 unique keys: us-east/2024, us-west/2024, us-east/2023
    expect(groups.size).toBe(3)
  })

  it("throws PartitionFieldError for missing fields", () => {
    const segments = partitionSegments("customer_id")
    const records = [
      { customer_id: 1 },
      { name: "no customer_id" }, // missing
    ]

    expect(() => groupRecordsByCustomPartition(records, segments)).toThrow(
      PartitionFieldError
    )
  })

  it("includes correct metadata for missing field in grouped records", () => {
    const segments = partitionSegments("customer_id")
    const records = [
      { customer_id: 1 },
      { name: "no customer_id" }, // missing
    ]

    let caught: PartitionFieldError | undefined
    try {
      groupRecordsByCustomPartition(records, segments)
    } catch (error) {
      caught = error as PartitionFieldError
    }

    expect(caught).toBeInstanceOf(PartitionFieldError)
    expect(caught?.fieldName).toBe("customer_id")
    expect(caught?.reason).toBe("missing")
    expect(caught?.recordIndex).toBe(1)
  })
})

describe("resolvePartitioningConfig — custom mode", () => {
  it("resolves format with / as custom mode", () => {
    const result = resolvePartitioningConfig(
      partitionSegments("customer_id/event_date:year")
    )
    expect(result.mode).toBe("custom")
    expect(result.segments).toStrictEqual([
      { column: "customer_id" },
      { column: "event_date", component: "year" },
    ])
  })

  it("resolves format with : as custom mode", () => {
    const result = resolvePartitioningConfig(
      partitionSegments("event_date:year")
    )
    expect(result.mode).toBe("custom")
    expect(result.segments).toStrictEqual([
      { column: "event_date", component: "year" },
    ])
  })

  it("resolves a plain column as custom mode", () => {
    const result = resolvePartitioningConfig(partitionSegments("event_date"))
    expect(result.mode).toBe("custom")
    expect(result.segments).toStrictEqual([{ column: "event_date" }])
  })

  it("resolves boolean false as disabled mode", () => {
    const result = resolvePartitioningConfig(false)
    expect(result.mode).toBe("disabled")
  })
})
