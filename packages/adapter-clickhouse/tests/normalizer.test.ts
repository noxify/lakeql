import type { ResponseNormalizationInput } from "@lakeql/response-transformer"
import { describe, expect, it } from "vitest"

import { clickhouseResponseNormalizer } from "../src/normalizer"

function input(
  overrides: Partial<ResponseNormalizationInput> = {}
): ResponseNormalizationInput {
  return {
    fields: [],
    response: [],
    schema: null,
    selectFields: ["id", "name"],
    ...overrides,
  }
}

function row(
  data: Record<string, unknown>,
  total = 42
): Record<string, unknown> {
  return {
    __lakeql_record_present: true,
    __lakeql_total_records: total,
    ...data,
  }
}

function countOnly(total: number): Record<string, unknown> {
  return { __lakeql_record_present: null, __lakeql_total_records: total }
}

describe("ClickHouse response normalizer", () => {
  it("accepts true as the record sentinel", () => {
    const result = clickhouseResponseNormalizer.normalize(
      input({ response: [row({ id: 1, name: "a" })] })
    )
    expect(result.totalCount).toBe(42)
    expect(result.data).toStrictEqual([{ id: 1, name: "a" }])
  })

  it("returns the total and no data row for the count-only row", () => {
    const result = clickhouseResponseNormalizer.normalize(
      input({ response: [countOnly(0)] })
    )
    expect(result.totalCount).toBe(0)
    expect(result.data).toStrictEqual([])
  })

  it("rejects false as a malformed sentinel", () => {
    expect(() =>
      clickhouseResponseNormalizer.normalize(
        input({
          response: [
            {
              __lakeql_record_present: false,
              __lakeql_total_records: 1,
              id: 0,
            },
          ],
        })
      )
    ).toThrow(/malformed/iu)
  })

  it("requires the total to be a number", () => {
    expect(() =>
      clickhouseResponseNormalizer.normalize(
        input({ response: [row({ id: 1 }, "3" as unknown as number)] })
      )
    ).toThrow(/total/iu)
  })

  it("keeps named tuples and maps as objects and null as null", () => {
    const result = clickhouseResponseNormalizer.normalize(
      input({
        response: [
          row({
            id: 1,
            name: null,
            address: { city: "Berlin", zip: 10_115 },
            tags: { a: 1 },
          }),
        ],
        selectFields: ["id", "name", "address", "tags"],
      })
    )
    expect(result.data).toStrictEqual([
      {
        id: 1,
        name: null,
        address: { city: "Berlin", zip: 10_115 },
        tags: { a: 1 },
      },
    ])
  })

  it("converts DateTime seconds to milliseconds", () => {
    const result = clickhouseResponseNormalizer.normalize(
      input({
        fields: [
          { column: "created_at", name: "created_at", type: "DateTime" },
        ],
        response: [row({ created_at: 1_782_864_000.5 })],
        selectFields: ["created_at"],
      })
    )
    expect(result.data).toStrictEqual([{ created_at: 1_782_864_000_500 }])
  })

  it("passes Date and DateTime strings through unchanged", () => {
    const result = clickhouseResponseNormalizer.normalize(
      input({
        fields: [
          { column: "shipped_on", name: "shipped_on", type: "Date" },
          { column: "note", name: "note", type: "String" },
        ],
        response: [
          row({ shipped_on: "2026-07-01", note: "2026-07-01 00:00:00.000" }),
        ],
        selectFields: ["shipped_on", "note"],
      })
    )
    expect(result.data).toStrictEqual([
      { shipped_on: "2026-07-01", note: "2026-07-01 00:00:00.000" },
    ])
  })
})
