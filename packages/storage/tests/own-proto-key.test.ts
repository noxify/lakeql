import { describe, expect, it } from "vitest"

import {
  enrichJsonSchemaWithAutoFill,
  generateCustomPartitionPath,
  groupRecordsByCustomPartition,
  injectAutoFillValues,
  PartitionFieldError,
} from "../src/write-pipeline"

describe("partition column lookup uses own keys", () => {
  it.each(["toString", "constructor", "__proto__", "valueOf"])(
    "treats %s as missing when the record has no own key of that name",
    (column) => {
      expect(() => generateCustomPartitionPath({}, [{ column }])).toThrow(
        PartitionFieldError
      )
      expect(() => groupRecordsByCustomPartition([{}], [{ column }])).toThrow(
        PartitionFieldError
      )
    }
  )
})
describe("auto-fill column named __proto__", () => {
  const field = { name: "__proto__" } as never

  it("keeps the schema column as an own property", () => {
    const schema = enrichJsonSchemaWithAutoFill(
      { type: "object", properties: { id: { type: "integer" } } },
      [field]
    )
    expect(Object.keys(schema.properties ?? {})).toStrictEqual([
      "id",
      "__proto__",
      "__proto___year",
      "__proto___month",
    ])
    expect(Object.getPrototypeOf(schema.properties)).toBe(Object.prototype)
  })

  it("writes the timestamp as an own property of the record", () => {
    const [record] = injectAutoFillValues(
      [{ id: 1 }],
      [field],
      new Date("2026-03-04T05:06:07.000Z")
    ) as [Record<string, unknown>]
    expect(Object.getOwnPropertyDescriptor(record, "__proto__")?.value).toBe(
      "2026-03-04T05:06:07.000Z"
    )
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
  })
})
