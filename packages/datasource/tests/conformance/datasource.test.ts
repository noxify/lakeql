import { runDataSourceConformanceTests } from "../../src/testing/conformance"
import type { DataSource } from "../../src/types/datasource"
// --- Minimal inline fake for running these tests until task 3.4 lands ---

async function* emptyGenerator<TRow>(): AsyncGenerator<TRow> {
  // yields nothing
}

function createFakeDataSource(): DataSource {
  return {
    adapter: "fake",
    capabilities: {
      query: true,
      stream: true,
      metadata: {
        catalogs: true,
        schemas: true,
        tables: true,
        views: true,
        columns: true,
      },
      write: {
        supported: true,
        modes: ["full_load", "append"],
      },
      ddl: {
        createTable: true,
        dropTable: true,
      },
    },
    typeMapper: {
      parseColumnType: () => ({ kind: "primitive", type: "String" }),
    },
    query: async () => [],
    stream: async () => emptyGenerator(),
    catalogs: async () => [],
    schemas: async () => [],
    tables: async () => [],
    views: async () => [],
    columns: async () => [],
    createTable: async () => {
      // no-op
    },
    dropTable: async () => {
      // no-op
    },
    qualifiedTableName: (config) =>
      `${config.catalog}.${config.schema}.${config.tableName}`,
    close: async () => {
      // no-op
    },
  }
}

// Run the conformance suite against the inline fake
runDataSourceConformanceTests(createFakeDataSource)

/**
 * Serializer and upload contract type-level tests belong in the future
 * storage contract package (per design decision 1). The package-boundary
 * test in this package already blocks `@lakeql/storage` imports, ensuring
 * the core datasource contracts remain independent of concrete storage
 * providers.
 */
