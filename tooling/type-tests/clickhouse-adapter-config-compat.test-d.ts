/**
 * Compile-time structural compatibility tests for `@lakeql/adapter-clickhouse`
 * and `@lakeql/config`, run via Vitest's `--typecheck` mode.
 *
 * This file imports from BOTH packages to verify that the ClickHouse adapter's
 * `clickhouseAdapterDefinition` is assignable to `AdapterDefinition<"clickhouse",
 * ClickHouseConnectionConfig>` and that `defineConfig()` infers the correct
 * connection type — without the adapter depending on @lakeql/config at
 * runtime.
 */

import { clickhouseAdapterDefinition } from "@lakeql/adapter-clickhouse"
import type {
  ClickHouseConnectionConfig,
  clickhouseAdapterFactory,
  validateClickHouseConfig,
} from "@lakeql/adapter-clickhouse"
import type {
  AdapterDefinition,
  DataSourceEntry,
  TypedLakeQLConfig,
} from "@lakeql/config"
import { describe, expectTypeOf, it } from "vitest"

describe("ClickHouse adapter / config structural compatibility", () => {
  it("clickhouseAdapterDefinition is assignable to AdapterDefinition<'clickhouse', ClickHouseConnectionConfig>", () => {
    expectTypeOf(clickhouseAdapterDefinition).toMatchTypeOf<
      AdapterDefinition<"clickhouse", ClickHouseConnectionConfig>
    >()

    // Value-level assignment catches runtime-observable shape differences the
    // type-level match might miss.
    const adapterDef: AdapterDefinition<
      "clickhouse",
      ClickHouseConnectionConfig
    > = clickhouseAdapterDefinition
    expectTypeOf(adapterDef).toMatchTypeOf<
      AdapterDefinition<"clickhouse", ClickHouseConnectionConfig>
    >()
  })

  it("adapterName is the literal 'clickhouse' (not widened to string)", () => {
    expectTypeOf(
      clickhouseAdapterDefinition.adapterName
    ).toEqualTypeOf<"clickhouse">()
  })

  it("factory is the exact clickhouseAdapterFactory reference", () => {
    expectTypeOf(clickhouseAdapterDefinition.factory).toEqualTypeOf<
      typeof clickhouseAdapterFactory
    >()
  })

  it("validateDataSourceConfig is validateClickHouseConfig", () => {
    expectTypeOf(
      clickhouseAdapterDefinition.validateDataSourceConfig
    ).toEqualTypeOf<typeof validateClickHouseConfig>()
  })

  it("definition omits registrationOptions and mergeDataSourceConfig as required fields", () => {
    type DefinitionKeys = keyof typeof clickhouseAdapterDefinition
    expectTypeOf<"registrationOptions">().not.toMatchTypeOf<DefinitionKeys>()
    expectTypeOf<"mergeDataSourceConfig">().not.toMatchTypeOf<DefinitionKeys>()
  })
})

describe("defineConfig() connection-type inference for ClickHouse", () => {
  type ClickHouseAdapters = readonly [typeof clickhouseAdapterDefinition]
  type ClickHouseEntry = DataSourceEntry<ClickHouseAdapters[number]>

  it("DataSourceEntry narrows connection to ClickHouseConnectionConfig", () => {
    expectTypeOf<
      ClickHouseEntry["connection"]
    >().toEqualTypeOf<ClickHouseConnectionConfig>()
  })

  it("DataSourceEntry narrows adapter to 'clickhouse'", () => {
    expectTypeOf<ClickHouseEntry["adapter"]>().toEqualTypeOf<"clickhouse">()
  })

  it("normalized TypedLakeQLConfig data sources carry the ClickHouse connection type", () => {
    type ClickHouseConfig = TypedLakeQLConfig<ClickHouseAdapters>
    type NormalizedEntry = ClickHouseConfig["dataSources"][string]

    expectTypeOf<
      NormalizedEntry["connection"]
    >().toEqualTypeOf<ClickHouseConnectionConfig>()
    expectTypeOf<NormalizedEntry["adapter"]>().toEqualTypeOf<"clickhouse">()
  })
})
