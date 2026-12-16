import type { EndpointFieldNode } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { generateQuery } from "../src"
import type { Where } from "../src"
import { testTrinoDialect } from "./test-dialect"

const fields: EndpointFieldNode[] = [
  { column: "id", name: "id", type: "BigInt" },
  { column: "count", name: "count", type: "UnsignedInteger" },
]

function compile(userQuery: unknown) {
  return generateQuery<Record<string, unknown>>({
    catalog: "hive",
    dialect: testTrinoDialect,
    fields,
    schema: "analytics",
    selectFields: ["id", "count"],
    sorting: [{ direction: "asc", field: "id" }],
    table: "events",
    userQuery: userQuery as Where,
  })
}

describe("filter values of 64-bit integers", () => {
  it.each([2n ** 53n + 1n, 2n ** 63n - 1n, 2n ** 64n - 1n, -(2n ** 63n)])(
    "hands the bigint %s to the dialect unchanged",
    (value) => {
      const query = compile({ id: { eq: value } })

      expect(query.parameters).toContain(value)
      expect(query.parameters.every((p) => typeof p === "bigint")).toBeTruthy()
    }
  )

  it("keeps every bigint of an in list and its operators", () => {
    const query = compile({ id: { in: [1n, 2n ** 62n], gt: 2n ** 53n } })

    expect(query.parameters).toStrictEqual(
      expect.arrayContaining([1n, 2n ** 62n, 2n ** 53n])
    )
    expect(query.sql).toContain(">")
  })

  it("keeps a number value of an UnsignedInt filter a number", () => {
    const query = compile({ count: { lte: 4_294_967_295 } })

    expect(query.parameters).toContain(4_294_967_295)
  })
})
