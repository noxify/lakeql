/**
 * Compile-time tests for the typed form of `createPermission` from
 * `@lakeql/api/helpers`, run via Vitest's `--typecheck` mode.
 *
 * The registry below mirrors what `create-registry` writes into
 * `config-registry.ts`: one `sourceConfig` per endpoint, `as const`, collected
 * in `allConfigs` `as const`. `@ts-expect-error` marks calls that must not
 * type-check; an unused directive fails the run.
 */
import { createPermission } from "@lakeql/api/helpers"
import type {
  PermissionBuilder,
  PermissionEntry,
  TypedPermissionBuilder,
} from "@lakeql/api/helpers"
import { describe, expectTypeOf, it } from "vitest"

const config_0 = {
  dataSource: "warehouse",
  adapter: "trino",
  catalog: "hive",
  schema: "sales",
  tableName: "orders",
} as const
const config_1 = {
  dataSource: "warehouse",
  adapter: "trino",
  catalog: "hive",
  schema: "sales",
  tableName: "customers",
} as const
const config_2 = {
  dataSource: "warehouse",
  adapter: "trino",
  catalog: "iceberg",
  schema: "finance",
  tableName: "ledger",
} as const
const config_3 = {
  dataSource: "lakehouse",
  adapter: "fabric",
  catalog: "main",
  schema: "events",
  tableName: "clicks",
} as const

const allConfigs = [config_0, config_1, config_2, config_3] as const
const emptyConfigs = [] as const

describe("typed createPermission", () => {
  const permission = createPermission<typeof allConfigs>()

  it("returns the typed builder for a filled registry", () => {
    expectTypeOf(permission).toEqualTypeOf<
      TypedPermissionBuilder<typeof allConfigs>
    >()
  })

  it("accepts configured names and wildcards", () => {
    const entry = permission("warehouse", (rule) => [
      rule({ schema: "sales", tables: ["orders", "customers"] }),
      rule({ catalog: "iceberg", schema: "finance", tables: ["ledger"] }),
      rule({ schema: "sales", tables: ["*"] }),
      rule({ schema: "*", tables: ["*"] }),
      rule({ schema: "*", tables: ["ledger"] }),
    ])
    expectTypeOf(entry).toEqualTypeOf<PermissionEntry>()

    permission("lakehouse", (rule) => [
      rule({ catalog: "main", schema: "events", tables: ["clicks"] }),
    ])
  })

  it("rejects a data source that is not in the registry", () => {
    // @ts-expect-error "unknown" is not a configured data source
    expectTypeOf(permission).toBeCallableWith("unknown", () => [])
  })

  it("limits schemas to the data source", () => {
    permission("warehouse", (rule) => {
      // @ts-expect-error "events" belongs to "lakehouse", not "warehouse"
      expectTypeOf(rule).toBeCallableWith({ schema: "events", tables: [] })
      return []
    })
  })

  it("limits tables to the schema", () => {
    permission("warehouse", (rule) => {
      // @ts-expect-error "ledger" is in "finance", not in "sales"
      expectTypeOf(rule).toBeCallableWith({
        schema: "sales",
        tables: ["ledger"],
      })
      return []
    })
  })

  it("limits catalogs to the data source", () => {
    permission("warehouse", (rule) => {
      expectTypeOf(rule).toBeCallableWith({
        // @ts-expect-error "main" is a catalog of "lakehouse"
        catalog: "main",
        schema: "sales",
        tables: ["orders"],
      })
      return []
    })
  })

  it("rejects a catalog that does not hold the schema", () => {
    permission("warehouse", (rule) => {
      // The pair is invalid, so the whole argument is rejected:
      // "sales" is in catalog "hive", not "iceberg".
      // @ts-expect-error catalog "iceberg" has no schema "sales"
      expectTypeOf(rule).toBeCallableWith({
        catalog: "iceberg",
        schema: "sales",
        tables: ["orders"],
      })
      return []
    })
  })
})

describe("createPermission without a registry", () => {
  it("falls back to strings while the registry is empty", () => {
    const permission = createPermission<typeof emptyConfigs>()
    expectTypeOf(permission).toEqualTypeOf<PermissionBuilder>()

    permission("any-source", (rule) => [
      rule({ catalog: "any", schema: "any", tables: ["any"] }),
    ])
  })

  it("keeps the direct string form", () => {
    const entry = createPermission("warehouse", (rule) => [
      rule({ schema: "sales", tables: ["orders"] }),
    ])
    expectTypeOf(entry).toEqualTypeOf<PermissionEntry>()
  })
})
