// oxlint-disable vitest/require-top-level-describe
import { runDataSourceConformanceTests } from "@lakeql/datasource/testing/conformance"
import { afterEach } from "vitest"

import { ClickHouseDataSource } from "../src/adapter"
import { asClient, createFakeClient } from "./fake-client"

const created: ClickHouseDataSource[] = []

afterEach(async () => {
  await Promise.all(created.splice(0).map(async (ds) => ds.close()))
})

runDataSourceConformanceTests(
  () => {
    const ds = new ClickHouseDataSource(
      asClient(createFakeClient()),
      "conformance-ds"
    )
    created.push(ds)
    return ds
  },
  {
    catalog: "clickhouse",
    schema: "analytics",
    table: "order_line_items",
    columnType: "INTEGER",
  }
)
