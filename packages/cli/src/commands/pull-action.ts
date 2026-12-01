// oxlint-disable no-await-in-loop
import path from "node:path"

import { parseColumns } from "@lakeql/column-parser"
import type { DataSource } from "@lakeql/datasource"
import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"

import type { SkippedPullTable } from "@/commands/skipped-tables"
import {
  PullNamingError,
  columnsToDefinition,
} from "@/pipeline/columns-to-definition"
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

      const parsedColumns = parseColumns(columnRecords)

      const qualifiedName = `${catalog}.${schema}.${table}`
      let definition: EndpointDefinitionFormat
      try {
        definition = columnsToDefinition({
          tableName: table,
          catalog,
          schema,
          parsedColumns,
          typeMapper: dataSource.typeMapper,
          dataSource: dataSourceName,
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
