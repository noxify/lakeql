import { DataSourceValidationError } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import type { JsonSchema } from "../src/converter"
import { transformRecord } from "../src/row-transform"

const dateTime: JsonSchema = { type: ["string", "null"], format: "date-time" }
const date: JsonSchema = { type: ["string", "null"], format: "date" }

function schemaOf(properties: Record<string, JsonSchema>): JsonSchema {
  return { type: "object", properties }
}

describe("date-time coercion", () => {
  it("reads a datetime without an offset as UTC", () => {
    const result = transformRecord(
      { at: "2026-01-01T00:30:00" },
      schemaOf({ at: dateTime })
    )
    expect(result["at"]).toStrictEqual(new Date("2026-01-01T00:30:00Z"))
  })

  it("keeps an explicit offset", () => {
    const result = transformRecord(
      { at: "2026-01-01T00:30:00+02:00" },
      schemaOf({ at: dateTime })
    )
    expect(result["at"]).toStrictEqual(new Date("2025-12-31T22:30:00Z"))
  })

  it("passes a Date through", () => {
    const value = new Date("2024-06-01T10:00:00Z")
    const result = transformRecord({ at: value }, schemaOf({ at: dateTime }))
    expect(result["at"]).toStrictEqual(value)
  })

  it.each([
    "2026-02-30T00:00:00Z",
    "2026-02-31T00:00:00Z",
    "2024-06-01T24:00:00Z",
    "1",
    "March 7, 2024",
    "2024-6-1",
    "2024-06-01 10:00:00",
    "garbage",
    "",
  ])("rejects %j and names the column", (value) => {
    const run = () => transformRecord({ at: value }, schemaOf({ at: dateTime }))
    expect(run).toThrow(DataSourceValidationError)
    expect(run).toThrow(/"at"/u)
  })

  it("names the dotted path of a nested column", () => {
    const schema = schemaOf({
      o: schemaOf({ list: { type: "array", items: dateTime } }),
    })
    const run = () => transformRecord({ o: { list: ["nope"] } }, schema)
    expect(run).toThrow(DataSourceValidationError)
    expect(run).toThrow(/"o\.list"/u)
  })
})

describe("date column coercion", () => {
  it("turns a Date into YYYY-MM-DD in UTC", () => {
    const result = transformRecord(
      { d: new Date("2024-01-01T23:30:00-05:00") },
      schemaOf({ d: date })
    )
    expect(result["d"]).toBe("2024-01-02")
  })

  it("keeps a string", () => {
    const result = transformRecord({ d: "2024-01-01" }, schemaOf({ d: date }))
    expect(result["d"]).toBe("2024-01-01")
  })

  it("rejects an invalid Date and names the column", () => {
    const record = { d: new Date("x") }
    expect(() => transformRecord(record, schemaOf({ d: date }))).toThrow(
      DataSourceValidationError
    )
    expect(() => transformRecord(record, schemaOf({ d: date }))).toThrow(/"d"/u)
  })
})
