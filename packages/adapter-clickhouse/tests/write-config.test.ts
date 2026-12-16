import { describe, expect, it } from "vitest"

import { validateClickHouseWriteConfig } from "../src/config"

function messageOf(value: unknown): string {
  try {
    validateClickHouseWriteConfig(value)
  } catch (error) {
    return (error as Error).message
  }
  return ""
}

describe(validateClickHouseWriteConfig, () => {
  it.each([undefined, null, {}])("accepts %j", (value) => {
    expect(messageOf(value)).toBe("")
  })

  it("accepts every option", () => {
    expect(
      messageOf({
        strategy: "insert",
        orderBy: ["order_id", "created_at"],
        batchSize: 500,
        autoCreateTable: true,
        asyncInsert: false,
      })
    ).toBe("")
  })

  it.each(["x", 1, []])("rejects the non-object %j", (value) => {
    expect(messageOf(value)).toContain("plain object")
  })

  it("rejects the storage strategy with a reason", () => {
    expect(messageOf({ strategy: "storage" })).toContain("not supported")
  })

  it("rejects an unknown strategy", () => {
    expect(messageOf({ strategy: "bulk" })).toContain('must be "insert"')
  })

  it.each(["partitionBy", "partitioning"])("rejects %s", (field) => {
    expect(messageOf({ [field]: ["day"] })).toContain("PARTITION BY")
  })

  it("rejects an unknown field and names it", () => {
    expect(messageOf({ tableProperties: {} })).toContain("tableProperties")
  })

  it.each([[[]], ["a"], [["a", "a"]], [["a", ""]], [[1]]])(
    "rejects orderBy %j",
    (orderBy) => {
      expect(messageOf({ orderBy })).toContain("orderBy")
    }
  )

  it.each([0, -1, 1.5, "10", Number.NaN])("rejects batchSize %j", (value) => {
    expect(messageOf({ batchSize: value })).toContain("batchSize")
  })

  it.each(["yes", 1])("rejects autoCreateTable %j", (value) => {
    expect(messageOf({ autoCreateTable: value })).toContain("autoCreateTable")
  })

  it.each(["yes", 0])("rejects asyncInsert %j", (value) => {
    expect(messageOf({ asyncInsert: value })).toContain("asyncInsert")
  })
})
