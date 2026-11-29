import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { exportToJson } from "@/core/io"
import { fromDefinition } from "@/core/mapping"
import { toSource } from "@/core/source"

import { expectErr, expectOk } from "./helpers"

const validDefinition: EndpointDefinitionFormat = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  dataSource: "warehouse",
  fields: [
    { name: "order_id", type: "String" },
    { name: "created_at", type: "DateTime" },
  ],
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: "created_at:year/created_at:month",
  },
}

describe(toSource, () => {
  it("prints a valid state as defineEndpoint source", () => {
    const result = expectOk(toSource(fromDefinition(validDefinition)))

    expect(result.source).toContain(
      'import { defineEndpoint } from "@lakeql/endpoint"'
    )
    expect(result.source).toContain("export default defineEndpoint(")
    expect(result.source).toContain("order_id")
    expect(result.source).toContain('"created_at:year"')
  })

  it("returns the same errors as the JSON export for an invalid state", () => {
    const state = fromDefinition({ ...validDefinition, tableName: "1bad" })

    const source = expectErr(toSource(state))
    const json = expectErr(exportToJson(state))

    expect(source.errors.length).toBeGreaterThan(0)
    expect(source.errors).toStrictEqual(json.errors)
  })
})
