import { describe, expect, it } from "vitest"

import type { DataSourceCapabilities } from "../../types/capabilities"
import type { DataSource } from "../../types/datasource"

/**
 * Where the conformance suite finds its read table on the data source under
 * test. The defaults suit a fake; a run against a real server passes the
 * coordinates of an existing table.
 */
export interface ConformanceCoordinates {
  /** Catalog that `schemas()` is called with. */
  catalog: string
  /** Schema that `tables()`, `views()` and `columns()` are called with. */
  schema: string
  /** Existing table that `columns()` and `qualifiedTableName()` use. */
  table: string
  /** Column type, in the data source's own syntax, for the DDL test column. */
  columnType: string
}
const DEFAULT_COORDINATES: ConformanceCoordinates = {
  catalog: "default",
  columnType: "INTEGER",
  schema: "public",
  table: "users",
}
/**
 * Reusable DataSource conformance test suite.
 *
 * Validates that a DataSource implementation satisfies the interface
 * contract. Adapter packages (Trino, Fabric, etc.) can import and run
 * this suite against their own implementations.
 *
 * @param factory - A zero-argument function that creates a fresh DataSource instance for each test run.
 * @param coordinates - Catalog, schema, table and column type the suite uses. Defaults to `default`, `public`, `users` and `INTEGER`.
 */
export function runDataSourceConformanceTests(
  factory: () => DataSource,
  coordinates: ConformanceCoordinates = DEFAULT_COORDINATES
): void {
  const { catalog, schema, table, columnType } = coordinates
  const ddlTable = `${table}_conformance_ddl`
  describe("DataSource conformance", () => {
    it("exposes adapter as a string", () => {
      const ds = factory()
      expect(ds.adapter).toBeTypeOf("string")
      expect(ds.adapter.length).toBeGreaterThan(0)
    })

    describe("capabilities", () => {
      it("exposes query and stream capability flags", () => {
        const ds = factory()
        const caps: DataSourceCapabilities = ds.capabilities

        expect(caps.query).toBeTypeOf("boolean")
        expect(caps.stream).toBeTypeOf("boolean")
      })

      it("exposes metadata capability flags", () => {
        const ds = factory()
        const caps: DataSourceCapabilities = ds.capabilities

        expect(caps.metadata.catalogs).toBeTypeOf("boolean")
        expect(caps.metadata.schemas).toBeTypeOf("boolean")
        expect(caps.metadata.tables).toBeTypeOf("boolean")
        expect(caps.metadata.views).toBeTypeOf("boolean")
        expect(caps.metadata.columns).toBeTypeOf("boolean")
      })

      it("exposes write capability flags", () => {
        const ds = factory()
        const caps: DataSourceCapabilities = ds.capabilities

        expect(caps.write.supported).toBeTypeOf("boolean")
        expect(Array.isArray(caps.write.modes)).toBeTruthy()
      })

      it("exposes ddl capability flags", () => {
        const ds = factory()
        const caps: DataSourceCapabilities = ds.capabilities

        expect(caps.ddl.createTable).toBeTypeOf("boolean")
        expect(caps.ddl.dropTable).toBeTypeOf("boolean")
      })
    })

    describe("query operations", () => {
      it("query() returns an array", async () => {
        const ds = factory()
        const result = await ds.query({ sql: "SELECT 1" })
        expect(Array.isArray(result)).toBeTruthy()
      })

      it("stream() returns an async iterable", async () => {
        const ds = factory()
        const generator = await ds.stream({ sql: "SELECT 1" })
        expect(generator[Symbol.asyncIterator]).toBeTypeOf("function")
      })
    })

    describe("metadata discovery", () => {
      it("catalogs() returns an array", async () => {
        const ds = factory()
        const result = await ds.catalogs()
        expect(Array.isArray(result)).toBeTruthy()
      })

      it("schemas() returns an array", async () => {
        const ds = factory()
        const result = await ds.schemas(catalog)
        expect(Array.isArray(result)).toBeTruthy()
      })

      it("tables() returns an array", async () => {
        const ds = factory()
        const result = await ds.tables(catalog, schema)
        expect(Array.isArray(result)).toBeTruthy()
      })

      it("views() returns an array", async () => {
        const ds = factory()
        const result = await ds.views(catalog, schema)
        expect(Array.isArray(result)).toBeTruthy()
      })

      it("columns() returns an array", async () => {
        const ds = factory()
        const result = await ds.columns(catalog, schema, table)
        expect(Array.isArray(result)).toBeTruthy()
      })
    })

    describe("DDL operations", () => {
      it("createTable() resolves without error", async () => {
        const ds = factory()
        await expect(
          ds.createTable({
            catalog,
            schema,
            table: ddlTable,
            columns: [{ name: "id", type: columnType }],
          })
        ).resolves.toBeUndefined()
      })

      it("dropTable() resolves without error", async () => {
        const ds = factory()
        await expect(
          ds.dropTable(catalog, schema, ddlTable)
        ).resolves.toBeUndefined()
      })
    })

    describe("utility methods", () => {
      it("qualifiedTableName() returns a string", () => {
        const ds = factory()
        const name = ds.qualifiedTableName({
          dataSource: "test",
          adapter: "fake",
          catalog,
          schema,
          tableName: table,
        })
        expect(name).toBeTypeOf("string")
        expect(name.length).toBeGreaterThan(0)
      })
    })

    describe("lifecycle", () => {
      it("close() resolves without error", async () => {
        const ds = factory()
        await expect(ds.close()).resolves.toBeUndefined()
      })
    })
  })
}
