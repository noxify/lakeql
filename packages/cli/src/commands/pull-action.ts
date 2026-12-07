// oxlint-disable no-await-in-loop
import path from "node:path"

import { parseColumnsWithIssues } from "@lakeql/column-parser"
import type { DataSource } from "@lakeql/datasource"
import { warning } from "@lakeql/logger/console"
import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"

import type { SkippedPullTable } from "@/commands/skipped-tables"
import {
  PullNamingError,
  columnsToDefinition,
} from "@/pipeline/columns-to-definition"
import { deriveNames } from "@/pipeline/derive-names"
import { generateEndpoint } from "@/pipeline/generate"
import { formatIssueLine } from "@/pipeline/load-endpoint-definition"
import type { EndpointDefinitionFormat } from "@/pipeline/schema"

export interface PullActionParams {
  dataSource: DataSource
  dataSourceName: string
  catalog: string
  schema: string
  tables: string[]
  resolvedTargetPath: string
  skipRegistry: boolean
  sourcePathOverride?: string
  /** Optional per-data-source prefix forwarded to the generation pipeline. */
  namePrefix?: string
  /**
   * Collects the tables whose definition is invalid. Such a table is skipped
   * and the next one is pulled; connection and write errors still throw.
   */
  skipped: SkippedPullTable[]
  onItemStart?: (itemName: string) => void
  onItemFinish?: (itemName: string, success: boolean) => void
}

/**
 * Registers the GraphQL names derived for a table and rejects a table whose
 * names equal those of a table registered earlier.
 *
 * @param owners - Derived name to owning table; updated on success.
 * @param schema - The schema of the table.
 * @param table - The table name.
 * @param namePrefix - The configured name prefix, if any.
 * @param dataSourceName - The data source name, for error context.
 *
 * @throws {PullNamingError} When a derived name is already owned by another table.
 */
function claimDerivedNames(
  owners: Map<string, string>,
  schema: string,
  table: string,
  namePrefix: string | undefined,
  dataSourceName: string
): void {
  const names = deriveNames(schema, table, namePrefix, dataSourceName)
  const entries = Object.values(names)
  for (const name of entries) {
    const owner = owners.get(name)
    if (owner !== undefined && owner !== table) {
      throw new PullNamingError(
        `Table "${table}" collides with "${owner}" after sanitizing: both become "${name}"; use create-endpoint with an explicit table.`
      )
    }
  }
  for (const name of entries) {
    owners.set(name, table)
  }
}

/**
 * Core pull logic — fetches columns from the data source and generates endpoints.
 * Shared by both interactive `pull` and `bulk-pull` flows.
 *
 * Each table is named (`name` is the sanitized column, `column` is set when it
 * differs) and validated before anything is written. A table that collides or
 * fails validation is added to `skipped` and not generated.
 */
export async function executePull(params: PullActionParams): Promise<void> {
  const {
    dataSource,
    dataSourceName,
    catalog,
    schema,
    tables,
    resolvedTargetPath,
    skipRegistry,
    sourcePathOverride,
    namePrefix,
    skipped,
    onItemStart,
    onItemFinish,
  } = params

  // Derived GraphQL names of the tables of this call, mapped to the table that
  // owns them.
  const derivedOwners = new Map<string, string>()
  for (const table of tables) {
    let succeeded = false
    onItemStart?.(table)

    try {
      const columnInfos = await dataSource.columns(catalog, schema, table)

      // Convert ColumnInfo[] to the Record<string, JSONType> expected by parseColumns.
      // ColumnInfo has { name, type, extra?, description? }. The column parser
      // expects { name: string; type: string } with the native type string.
      const columnRecords = columnInfos.map((col) => ({
        name: col.name,
        type: col.type,
        extra: col.extra ?? "",
        description: col.description ?? "",
      }))

      const { columns: parsedColumns, unreadable } =
        parseColumnsWithIssues(columnRecords)

      const qualifiedName = `${catalog}.${schema}.${table}`
      for (const column of unreadable) {
        // oxlint-disable-next-line no-console
        console.log(
          warning(
            `Table "${qualifiedName}": cannot read the type "${column.type}" of column "${column.name}"; the field is generated as String.`
          )
        )
      }
      let definition: EndpointDefinitionFormat
      try {
        definition = columnsToDefinition({
          tableName: table,
          catalog,
          schema,
          parsedColumns,
          typeMapper: dataSource.typeMapper,
          dataSource: dataSourceName,
          unreadableColumns: unreadable.map((column) => column.name),
        })
      } catch (error) {
        if (error instanceof PullNamingError) {
          skipped.push({
            table: qualifiedName,
            reasons: [`  - ${error.message}`],
          })
          continue
        }
        throw error
      }

      const validation = validateEndpointDefinition(definition)
      if (!validation.ok) {
        skipped.push({
          table: qualifiedName,
          reasons: [
            ...validation.issues.map(formatIssueLine),
            '  - Use create-endpoint with an explicit "column" and a valid "name" for this table.',
          ],
        })
        continue
      }

      try {
        claimDerivedNames(
          derivedOwners,
          schema,
          table,
          namePrefix,
          dataSourceName
        )
      } catch (error) {
        if (error instanceof PullNamingError) {
          skipped.push({
            table: qualifiedName,
            reasons: [`  - ${error.message}`],
          })
          continue
        }
        throw error
      }
      const targetPath = path.join(
        resolvedTargetPath,
        "schemas/generated",
        dataSourceName,
        catalog,
        schema,
        table
      )

      await generateEndpoint({
        definition: validation.definition,
        outputDir: targetPath,
        skipRegistry,
        sourcePathOverride,
        adapter: dataSource.adapter,
        dataSourceName,
        namePrefix,
      })

      succeeded = true
    } finally {
      onItemFinish?.(table, succeeded)
    }
  }
}
