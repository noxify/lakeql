import fs from "node:fs/promises"

import type { TrinoClient } from "@lakeql/trino-client"
import { Files } from "files-sdk"
import { s3 } from "files-sdk/s3"

import type { ColumnDefinition, ConnectorType } from "./config"
import { MINITRINO } from "./defaults"

/** Quotes a Trino identifier, doubling embedded double quotes. */
function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

/** Quotes a Trino string literal, doubling embedded single quotes. */
function quoteLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/** Builds the `DROP TABLE IF EXISTS` statement with every path part quoted. */
export function buildDropTableSql(props: {
  catalog: string
  schema: string
  table: string
}): string {
  const { catalog, schema, table } = props
  return `DROP TABLE IF EXISTS ${[catalog, schema, table].map(quoteIdentifier).join(".")}`
}

/**
 * Builds the `CREATE TABLE` statement for an external Parquet table.
 * Column types are trusted DDL text and are emitted unchanged.
 */
export function buildCreateTableSql(props: {
  catalog: string
  schema: string
  table: string
  columns: ColumnDefinition[]
  bucket: string
  s3Prefix: string
}): string {
  const { catalog, schema, table, columns, bucket, s3Prefix } = props
  const columnDefs = columns
    .map(({ name, type }) => `${quoteIdentifier(name)} ${type}`)
    .join(",\n  ")
  const location = quoteLiteral(`s3a://${bucket}/${s3Prefix}`)
  return `CREATE TABLE ${catalog}.${quoteIdentifier(schema)}.${quoteIdentifier(table)} (\n  ${columnDefs}\n)\nWITH (\n  external_location = ${location},\n  format = 'PARQUET'\n)`
}

/**
 * Interface for seed connectors.
 * Each connector knows how to provision schema, upload data, and create tables
 * for its specific backend.
 */
export interface SeedConnector {
  type: ConnectorType

  /** Ensures the Trino schema exists (connector-specific DDL). */
  ensureSchema: (catalog: string, schema: string) => Promise<void>

  /**
   * Executes a full seed cycle for one definition:
   * Drop existing table → Delete existing data → Upload new data → Create table
   */
  seed: (props: {
    catalog: string
    schema: string
    table: string
    columns: ColumnDefinition[]
    parquetFilePath: string
  }) => Promise<void>
}

/**
 * Creates a Hive seed connector that:
 * - Creates schemas with S3 location
 * - Uploads Parquet files to MinIO
 * - Creates external tables pointing to the uploaded data
 */
export function createHiveSeedConnector(client: TrinoClient): SeedConnector {
  const { bucket, endpoint, region, credentials } = MINITRINO.minio

  const files = new Files({
    adapter: s3({
      bucket,
      region,
      endpoint,
      credentials,
      forcePathStyle: true,
    }),
  })

  return {
    type: "hive",

    async ensureSchema(catalog: string, schema: string): Promise<void> {
      await client.query({
        sql: `CREATE SCHEMA IF NOT EXISTS ${catalog}.${quoteIdentifier(schema)} WITH (location = ${quoteLiteral(`s3a://${bucket}/${schema}`)})`,
      })
    },

    async seed({ catalog, schema, table, columns, parquetFilePath }) {
      const s3Prefix = `${schema}/${table}/`
      const s3Target = `${s3Prefix}data.parquet`

      // 1. Drop existing table
      await client.query({
        sql: buildDropTableSql({ catalog, schema, table }),
      })

      // 2. Delete existing data in MinIO prefix
      const existingKeys: string[] = []
      for await (const file of files.listAll({ prefix: s3Prefix })) {
        existingKeys.push(file.key)
      }
      if (existingKeys.length > 0) {
        await files.delete(existingKeys)
      }

      // 3. Upload new Parquet file from disk
      const fileBuffer = await fs.readFile(parquetFilePath)
      await files.upload(s3Target, fileBuffer)

      // 4. Create table pointing to the uploaded data
      await client.query({
        sql: buildCreateTableSql({
          catalog,
          schema,
          table,
          columns,
          bucket,
          s3Prefix,
        }),
      })
    },
  }
}

/**
 * ClickHouse connector stub — not yet implemented.
 * The interface is prepared for future implementation.
 */
export function createClickHouseSeedConnector(): SeedConnector {
  return {
    type: "clickhouse",

    ensureSchema(): Promise<void> {
      throw new Error(
        "ClickHouse connector is not yet implemented. " +
          "Contributions welcome — see .kiro/specs/seed-command/design.md for the planned flow."
      )
    },

    seed(): Promise<void> {
      throw new Error(
        "ClickHouse connector is not yet implemented. " +
          "Contributions welcome — see .kiro/specs/seed-command/design.md for the planned flow."
      )
    },
  }
}

/**
 * Factory: creates the appropriate seed connector for the given type.
 */
export function createSeedConnector(
  type: ConnectorType,
  client: TrinoClient
): SeedConnector {
  switch (type) {
    case "hive": {
      return createHiveSeedConnector(client)
    }
    case "clickhouse": {
      return createClickHouseSeedConnector()
    }
    default: {
      throw new Error(`Unknown connector type: ${type}`)
    }
  }
}
