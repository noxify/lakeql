// oxlint-disable no-await-in-loop
import crypto from "node:crypto"

import {
  DataSourceValidationError,
  DecimalValue,
  fitDecimal,
  jsonSchemaToColumns,
} from "@lakeql/datasource"
import type { ColumnTypeNode, LoadStrategy } from "@lakeql/datasource"
import { parseISODate } from "@lakeql/parquet"
import type { JsonSchema } from "@lakeql/parquet"
import { AUTO_FILL_WRITE_TIMESTAMP } from "@lakeql/schema-generator/endpoint-schema"
import type { PartitioningComponent } from "@lakeql/schema-generator/endpoint-schema"

import type { Serializer } from "./serializer/types"
import type { StorageOperations } from "./storage-operations"
import type {
  ManagedTableDefinition,
  TableManager,
  TableManagerCallOptions,
} from "./table-manager/types"
import { WritePipelineError } from "./write-pipeline-error"

/**
 * Configuration for the write pipeline.
 *
 * Receives pre-resolved dependencies (StorageOperations, TableManager, Serializer)
 * rather than constructing them internally. The caller (e.g. TrinoWriteStrategy)
 * is responsible for building these from the DataSource storage config.
 */
export interface WritePipelineConfig {
  /**
   * The load strategy for this endpoint.
   * @default "full_load"
   */
  loadStrategy?: LoadStrategy
  /** The base path for storing serialized files. */
  basePath: string
  /** Hive table definition for DDL management. */
  table: {
    catalog: string
    schema: string
    tableName: string
  }
  /**
   * Pre-built storage operations for file upload/delete/list.
   * Constructed by the caller from a files-sdk `Files` instance.
   */
  storage: StorageOperations
  /**
   * TableManager for DDL operations.
   * Injected by the caller (e.g. TrinoWriteStrategy constructs and injects a HiveTableManager).
   */
  tableManager: TableManager
  /**
   * Serializer for converting records to binary format.
   * Injected by the caller (e.g. parquetSerializer()).
   */
  serializer: Serializer
  /**
   * Partitioning segments, one per directory level, keyed by the real column
   * name (not the API name). `false`, an empty array or an absent value
   * disables partitioning. Governs only the on-disk path layout.
   */
  partitioning?: false | readonly PartitionSegment[]
  /**
   * Server-populated auto-fill fields for this write. Each entry names a
   * top-level field the pipeline stamps from the shared write clock on every
   * schema-writing load (`append`, `full_load_append`), together with its
   * derived `_year`/`_month` companion columns. Independent of
   * {@link WritePipelineConfig.partitioning}: the columns are always populated
   * when auto-fill fields are present, even when partitioning is disabled
   * (C4/C10).
   */
  autoFillFields?: { name: string; kind: "write_timestamp" }[]
  /** When true, shadow tables are retained after successful DDL. Default: false. */
  keepShadowTables?: boolean
}

/**
 * Input for the write pipeline execution.
 */
export interface WritePipelineInput {
  /** The records to persist. Accepts any array of objects with string keys. */
  // biome-ignore lint: Records from GraphQL input types have optional/nullable properties
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  records: Record<string, any>[]
  /** The JSON Schema describing the record structure. */
  jsonSchema: JsonSchema
  /** Pipeline configuration. */
  config: WritePipelineConfig
}

/**
 * Generates a flat file path (no partitioning).
 */
export function generateFlatPath(extension = "parquet"): string {
  return `${crypto.randomUUID()}.${extension}`
}

/**
 * Resolved partitioning mode after normalizing the raw config.
 */
export type PartitionMode = "disabled" | "custom"

/**
 * The normalized partitioning configuration used internally by the pipeline.
 */
export interface ResolvedPartitioning {
  mode: PartitionMode
  /** The partition segments; empty when partitioning is disabled. */
  segments: readonly PartitionSegment[]
}

/**
 * Normalizes the raw partitioning config into a resolved structure. A
 * non-empty segment array resolves to `custom`; `false`, an empty array and an
 * absent value resolve to `disabled`.
 *
 * @param partitioning - The raw partitioning value; absent resolves to `false`.
 * @returns The resolved partitioning mode and segments.
 */
export function resolvePartitioningConfig(
  partitioning: false | readonly PartitionSegment[] = false
): ResolvedPartitioning {
  if (partitioning === false || partitioning.length === 0) {
    return { mode: "disabled", segments: [] }
  }
  return { mode: "custom", segments: partitioning }
}

/**
 * A write-timestamp auto-fill field to populate on a schema-writing load.
 */
export interface AutoFillField {
  /** The top-level field name to stamp from the shared write clock. */
  name: string
  /** The auto-fill kind; only `"write_timestamp"` is supported today. */
  kind: "write_timestamp"
}

/**
 * Defines `name` as an own data property of `target`. Plain assignment would
 * hit the prototype setter for a column named `__proto__`.
 */
function defineOwn(
  target: Record<string, unknown>,
  name: string,
  value: unknown
): void {
  Object.defineProperty(target, name, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  })
}
/**
 * Enriches a JSON Schema with the columns derived from the given auto-fill
 * fields: for each field `<name>` it adds a `date-time` string column `<name>`
 * and the integer companions `<name>_year` / `<name>_month` (NFR1 — companion
 * names come from the shared {@link AUTO_FILL_WRITE_TIMESTAMP} contract).
 * Returns a new schema object (does not mutate the input).
 *
 * @param jsonSchema - The base schema to enrich.
 * @param autoFillFields - The auto-fill fields whose columns to add.
 * @returns A new schema including every auto-fill column.
 */
export function enrichJsonSchemaWithAutoFill(
  jsonSchema: JsonSchema,
  autoFillFields: AutoFillField[]
): JsonSchema {
  const properties = { ...jsonSchema.properties }
  for (const field of autoFillFields) {
    defineOwn(properties, field.name, { type: "string", format: "date-time" })
    defineOwn(
      properties,
      `${field.name}${AUTO_FILL_WRITE_TIMESTAMP.yearSuffix}`,
      { type: "integer" }
    )
    defineOwn(
      properties,
      `${field.name}${AUTO_FILL_WRITE_TIMESTAMP.monthSuffix}`,
      { type: "integer" }
    )
  }
  return { ...jsonSchema, properties }
}

/**
 * Populates the auto-fill columns on every record from a single shared write
 * clock: for each field `<name>` sets `<name>` to the ISO timestamp,
 * `<name>_year` to the UTC year, and `<name>_month` to the UTC month (1–12).
 * All fields share the one `timestamp` value (C14). Returns a new record array
 * (does not mutate the input).
 *
 * @param records - The records to populate.
 * @param autoFillFields - The auto-fill fields to populate.
 * @param timestamp - The shared write clock applied to every field and record.
 * @returns A new array of populated records.
 */
export function injectAutoFillValues(
  records: Record<string, unknown>[],
  autoFillFields: AutoFillField[],
  timestamp: Date
): Record<string, unknown>[] {
  const isoValue = timestamp.toISOString()
  const year = timestamp.getUTCFullYear()
  const month = timestamp.getUTCMonth() + 1
  return records.map((record) => {
    const next = { ...record }
    for (const field of autoFillFields) {
      defineOwn(next, field.name, isoValue)
      defineOwn(
        next,
        `${field.name}${AUTO_FILL_WRITE_TIMESTAMP.yearSuffix}`,
        year
      )
      defineOwn(
        next,
        `${field.name}${AUTO_FILL_WRITE_TIMESTAMP.monthSuffix}`,
        month
      )
    }
    return next
  })
}

/**
 * Why a record's partition field was rejected: `invalid_value` is a value that
 * is not a string, number, `bigint` or boolean, or a string with a lone
 * surrogate.
 */
export type PartitionFieldReason =
  | "missing"
  | "null"
  | "invalid_date"
  | "invalid_value"
/**
 * Error thrown when a record's partition field is missing, null, or invalid.
 *
 * It is invalid caller input, so it is a {@link DataSourceValidationError}
 * with the column as `field`, and the API sends it back as a 400.
 */
export class PartitionFieldError extends DataSourceValidationError {
  /** The real column name of the partition segment. */
  readonly fieldName: string
  readonly reason: PartitionFieldReason
  readonly recordIndex: number

  constructor(
    fieldName: string,
    reason: PartitionFieldReason,
    recordIndex: number,
    value?: unknown
  ) {
    super(
      reason === "missing"
        ? `Partition field "${fieldName}" not found in record at index ${recordIndex}`
        : reason === "null"
          ? `Partition field "${fieldName}" is null/empty in record at index ${recordIndex}`
          : reason === "invalid_value"
            ? `Partition field "${fieldName}" must be a well-formed string, number or boolean in record at index ${recordIndex}`
            : `Partition field "${fieldName}" has invalid date value "${value}" in record at index ${recordIndex}`,
      { field: fieldName, ...(reason === "invalid_value" ? {} : { value }) }
    )
    this.name = "PartitionFieldError"
    this.fieldName = fieldName
    this.reason = reason
    this.recordIndex = recordIndex
  }
}

/**
 * One directory level of the partition layout.
 */
export interface PartitionSegment {
  /** The real column name to read from each record. */
  column: string
  /** If set, extract this date component from the column's ISO date value. */
  component?: PartitioningComponent
}

/**
 * Characters that Hive escapes in a partition value, besides the control
 * characters `0x01` to `0x1F` and `0x7F`. Trino reads them back the same way.
 */
const PARTITION_VALUE_ESCAPED = new Set("\"#%'*/:=?\\{[]^")

/**
 * Escapes a partition value for use in a path segment the way Hive does:
 * each reserved character becomes `%` and its two-digit upper-case hex code
 * (`a/b` becomes `a%2Fb`). Without it a value could add directory levels,
 * collide with another value, or break the `column=value` form that readers
 * parse.
 *
 * @param value - The raw partition value.
 * @returns The value, safe to use after `column=` in a path.
 */
export function escapePartitionValue(value: string): string {
  let escaped = ""
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    escaped +=
      code < 0x20 || code === 0x7f || PARTITION_VALUE_ESCAPED.has(char)
        ? `%${code.toString(16).toUpperCase().padStart(2, "0")}`
        : char
  }
  return escaped
}

/**
 * The columns of a partitioned table with their types: the optional last
 * parameter of {@link generateCustomPartitionPath} and
 * {@link groupRecordsByCustomPartition}. It tells a raw segment what type its
 * column has, which a `Decimal` needs to format its value.
 */
export type PartitionColumnTypes = readonly {
  name: string
  type: ColumnTypeNode
}[]
/**
 * The text of a decimal partition value, padded to the scale of the column
 * (`12.5` and `12.50` land in one directory). Accepts a `DecimalValue`, decimal
 * text and a `bigint`; anything else, or a value that does not fit the column,
 * is `undefined`.
 */
function decimalPartitionText(
  value: unknown,
  type: Extract<ColumnTypeNode, { kind: "decimal" }>
): string | undefined {
  if (
    typeof value !== "string" &&
    typeof value !== "bigint" &&
    !DecimalValue.is(value)
  ) {
    return undefined
  }
  const fit = fitDecimal(value, type.precision, type.scale)
  return fit.ok ? fit.text : undefined
}
/**
 * One `column=value` path segment for a raw (non-date) partition value.
 *
 * Only a string without lone surrogates, a number, a `bigint` or a boolean is
 * accepted; their `String(value)` is the same on every server. An array,
 * object or `Date` has no stable text form. For a `decimal` column (found in
 * `partitionColumns`) the value is a `DecimalValue`, decimal text or a
 * `bigint`, formatted padded to the scale of the column; without the column
 * types a `DecimalValue` has no text form here and is rejected.
 */
function rawSegment(
  column: string,
  value: unknown,
  recordIndex: number,
  partitionColumns?: PartitionColumnTypes
): string {
  const columnType = partitionColumns?.find((c) => c.name === column)?.type
  const text =
    columnType?.kind === "decimal"
      ? decimalPartitionText(value, columnType)
      : rawText(value)
  if (text === undefined) {
    throw new PartitionFieldError(column, "invalid_value", recordIndex)
  }
  // Hive stores partition column names in lower case and writes the
  // directories that way. Trino does not reliably match a mixed-case directory
  // name that also contains a space or another special character, so the
  // table would read no rows from it. The value keeps its case.
  return `${column.toLowerCase()}=${escapePartitionValue(text)}`
}
/** The text of an accepted raw partition value, or `undefined` when it is rejected. */
function rawText(value: unknown): string | undefined {
  switch (typeof value) {
    case "string": {
      return isWellFormed(value) ? value : undefined
    }
    case "number":
    case "bigint":
    case "boolean": {
      return String(value)
    }
    default: {
      return undefined
    }
  }
}
/** Whether `value` has no lone surrogate. */
function isWellFormed(value: string): boolean {
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(
    value
  )
}

/**
 * Extracts a date component value from a Date object, zero-padded.
 */
function extractDateComponent(
  date: Date,
  component: PartitioningComponent
): string {
  switch (component) {
    case "year": {
      return date.getUTCFullYear().toString().padStart(4, "0")
    }
    case "month": {
      return (date.getUTCMonth() + 1).toString().padStart(2, "0")
    }
    case "day": {
      return date.getUTCDate().toString().padStart(2, "0")
    }
    case "hour": {
      return date.getUTCHours().toString().padStart(2, "0")
    }
    case "minute": {
      return date.getUTCMinutes().toString().padStart(2, "0")
    }
    case "second": {
      return date.getUTCSeconds().toString().padStart(2, "0")
    }
    default: {
      const _exhaustive: never = component
      throw new Error(`Unknown date component: ${_exhaustive}`)
    }
  }
}
/**
 * Generates a custom partition path from a record and parsed segments.
 * For each segment:
 * - Without component: formats as `column=<value>`
 * - With component: parses the field as ISO date, extracts the component, formats as `component=<value>`
 * Appends `/<uuid>.<extension>` at the end.
 *
 * @param record - The record to place.
 * @param segments - The partition segments, in directory order.
 * @param recordIndex - The index of the record, for error messages.
 * @param extension - The file extension.
 * @param partitionColumns - The columns with their types. Without it a raw
 *   segment is formatted from the JavaScript type of the value, and a
 *   `DecimalValue` is rejected as `invalid_value`.
 * @throws {PartitionFieldError} if a referenced field is missing, null, or (for date segments) not a valid ISO date
 */
export function generateCustomPartitionPath(
  record: Record<string, unknown>,
  segments: readonly PartitionSegment[],
  recordIndex = 0,
  extension = "parquet",
  partitionColumns?: PartitionColumnTypes
): string {
  const pathParts: string[] = []

  for (const segment of segments) {
    if (!Object.hasOwn(record, segment.column)) {
      throw new PartitionFieldError(segment.column, "missing", recordIndex)
    }

    const value = record[segment.column]
    if (value === null || value === undefined || value === "") {
      throw new PartitionFieldError(segment.column, "null", recordIndex)
    }

    if (segment.component) {
      // Date component extraction
      const date = parseISODate(String(value))
      if (!date) {
        throw new PartitionFieldError(
          segment.column,
          "invalid_date",
          recordIndex,
          value
        )
      }
      const componentValue = extractDateComponent(date, segment.component)
      pathParts.push(`${segment.component}=${componentValue}`)
    } else {
      // Raw value extraction
      pathParts.push(
        rawSegment(segment.column, value, recordIndex, partitionColumns)
      )
    }
  }

  const uuid = crypto.randomUUID()
  return `${pathParts.join("/")}/${uuid}.${extension}`
}

/** Type of a partition column that holds a date component such as `year=2026`. */
const DATE_COMPONENT_PARTITION_TYPE: ColumnTypeNode = {
  kind: "scalar",
  name: "VARCHAR",
}

/** Data and partition columns of a table whose files are partitioned. */
export interface PartitionedTableColumns {
  /** The data columns, without the columns of raw segments. */
  columns: ManagedTableDefinition["columns"]
  /** One partition column per segment, in directory order. */
  partitionColumns: NonNullable<ManagedTableDefinition["partitionColumns"]>
}

/**
 * Derives the partition columns a table needs to read the directories that
 * {@link groupRecordsByCustomPartition} writes.
 *
 * Each segment becomes one partition column named like its directory: a raw
 * segment `region` keeps the column's type and is removed from the data
 * columns, because its value comes from the path. A date segment
 * `event_date:year` becomes a `VARCHAR` column `year` holding the zero-padded
 * value, and `event_date` stays a data column.
 *
 * @param columns - The data columns of the write.
 * @param segments - The partition segments, in directory order.
 * @returns The data columns and the partition columns.
 * @throws {Error} When a layout cannot be declared as a table: two segments
 *   that write the same directory name, a directory named like a data column
 *   (both compared case-insensitively, as Trino does), or a raw segment whose
 *   column is missing or neither a scalar nor a decimal.
 */
export function partitionedTableColumns(
  columns: ManagedTableDefinition["columns"],
  segments: readonly PartitionSegment[]
): PartitionedTableColumns {
  const partitionColumns: PartitionedTableColumns["partitionColumns"] = []
  const directories = new Map<string, string>()
  const rawColumns = new Set<string>()

  for (const segment of segments) {
    const name = segment.component ?? segment.column
    const key = name.toLowerCase()
    if (directories.has(key)) {
      throw new Error(
        `Partitioning: the partition directory "${name}" is used by more than one segment. A table cannot declare two partition columns with one name, so the files could not be read. Use each directory name once.`
      )
    }
    directories.set(key, name)

    if (segment.component) {
      partitionColumns.push({ name, type: DATE_COMPONENT_PARTITION_TYPE })
      continue
    }
    const column = columns.find((c) => c.name === segment.column)
    if (column === undefined) {
      throw new Error(
        `Partitioning: the partition segment "${segment.column}" names no column of the table.`
      )
    }
    if (column.type.kind !== "scalar" && column.type.kind !== "decimal") {
      throw new Error(
        `Partitioning: the partition column "${column.name}" must have a scalar or decimal type, not ${column.type.kind}.`
      )
    }
    partitionColumns.push({ name: column.name, type: column.type })
    rawColumns.add(column.name)
  }

  const dataColumns = columns.filter((c) => !rawColumns.has(c.name))
  for (const column of dataColumns) {
    const directory = directories.get(column.name.toLowerCase())
    if (directory !== undefined) {
      throw new Error(
        `Partitioning: the partition directory "${directory}" has the name of the column "${column.name}". A table cannot have a partition column and a data column with one name, so the files could not be read. Rename the column.`
      )
    }
  }

  return { columns: dataColumns, partitionColumns }
}

/**
 * Groups records by their custom partition path.
 * Records with the same partition key go to the same file (one UUID per unique partition key).
 *
 * @param records - The records to group.
 * @param segments - The partition segments, in directory order.
 * @param extension - The file extension.
 * @param partitionColumns - The columns with their types. Without it a raw
 *   segment is formatted from the JavaScript type of the value, and a
 *   `DecimalValue` is rejected as `invalid_value`.
 * @throws {PartitionFieldError} if any record has a missing, null, or invalid field value
 */
export function groupRecordsByCustomPartition(
  records: Record<string, unknown>[],
  segments: readonly PartitionSegment[],
  extension = "parquet",
  partitionColumns?: PartitionColumnTypes
): Map<string, Record<string, unknown>[]> {
  // First pass: compute the partition key for each record (without UUID)
  const keyToRecords = new Map<string, Record<string, unknown>[]>()

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i] as Record<string, unknown>
    const keyParts: string[] = []

    for (const segment of segments) {
      if (!Object.hasOwn(record, segment.column)) {
        throw new PartitionFieldError(segment.column, "missing", i)
      }

      const value = record[segment.column]
      if (value === null || value === undefined || value === "") {
        throw new PartitionFieldError(segment.column, "null", i)
      }

      if (segment.component) {
        const date = parseISODate(String(value))
        if (!date) {
          throw new PartitionFieldError(
            segment.column,
            "invalid_date",
            i,
            value
          )
        }
        const componentValue = extractDateComponent(date, segment.component)
        keyParts.push(`${segment.component}=${componentValue}`)
      } else {
        keyParts.push(rawSegment(segment.column, value, i, partitionColumns))
      }
    }

    const key = keyParts.join("/")
    const group = keyToRecords.get(key) ?? []
    group.push(record)
    keyToRecords.set(key, group)
  }

  // Second pass: assign a UUID to each unique partition key
  const result = new Map<string, Record<string, unknown>[]>()
  for (const [key, groupRecords] of keyToRecords) {
    const uuid = crypto.randomUUID()
    const path = `${key}/${uuid}.${extension}`
    result.set(path, groupRecords)
  }

  return result
}

/**
 * Executes the write pipeline:
 * 1. Serialize records via the injected Serializer
 * 2. Upload to storage via pre-built StorageOperations
 * 3. Manage Hive table DDL via injected TableManager
 *
 * Behavior varies by load strategy:
 * - full_load: delete existing → upload latest.<ext> → recreate table (partitioning ignored)
 * - full_load_append: full_load steps + append to all.<ext>/<partition_path>/ → recreate table pair
 * - append: upload to all.<ext>/<partition_path>/ only → recreate single table
 *
 * Defaults to full_load when loadStrategy is not specified.
 *
 * An empty `records` array is a no-op for `full_load` and `full_load_append`:
 * nothing is uploaded, and the existing table and files stay untouched.
 *
 * A failed upload in a partitioned write removes the files this call already
 * uploaded. A failed delete of the old files after the DDL is retried once and
 * then thrown as a `cleanup` {@link WritePipelineError} (`committed: true`).
 *
 * @throws {WritePipelineError} with phase `cleanup` when the old files could not be deleted
 * @throws {Error} if any other step fails (pipeline stops at first error)
 */
export async function executeWritePipeline(
  input: WritePipelineInput
): Promise<void> {
  const { records, jsonSchema, config } = input
  const loadStrategy: LoadStrategy = config.loadStrategy ?? "full_load"
  const { basePath, table, storage, serializer } = config

  // An empty batch must not delete or recreate an existing table.
  if (
    records.length === 0 &&
    (loadStrategy === "full_load" || loadStrategy === "full_load_append")
  ) {
    return
  }

  // Use injected table manager
  const hiveManager = config.tableManager

  // Per-call keepShadowTables override forwarded to the table manager.
  // The pipeline carries the caller-resolved value (DataSourceWriteConfig >
  // WritePipelineConfig); the manager falls back to its own config when unset.
  const tableManagerOptions: TableManagerCallOptions = {
    keepShadowTables: config.keepShadowTables,
  }

  // Resolve partitioning
  const partitioning = resolvePartitioningConfig(config.partitioning)

  // For full_load, partitioning is irrelevant — existing behavior unchanged
  if (loadStrategy === "full_load") {
    const output = await serializer.serialize(records, jsonSchema)
    const columns = jsonSchemaToColumns(jsonSchema)
    await executeFullLoad({
      storage,
      hiveManager,
      buffer: output.buffer,
      extension: output.extension,
      contentType: output.contentType,
      basePath,
      table,
      columns,
      tableManagerOptions,
    })
    return
  }

  // Populate auto-fill columns from a single shared write clock, gated on the
  // presence of autoFillFields and NOT on the partitioning mode (C10/C14).
  let effectiveSchema = jsonSchema
  let effectiveRecords = records
  const now = new Date()

  const autoFillFields = config.autoFillFields ?? []
  if (autoFillFields.length > 0) {
    effectiveSchema = enrichJsonSchemaWithAutoFill(jsonSchema, autoFillFields)
    effectiveRecords = injectAutoFillValues(records, autoFillFields, now)
  }

  const columns = jsonSchemaToColumns(effectiveSchema)

  switch (partitioning.mode) {
    case "disabled": {
      const output = await serializer.serialize(
        effectiveRecords,
        effectiveSchema
      )
      const flatPath = generateFlatPath(output.extension)
      const allPath = `${basePath}/all.${output.extension}/${flatPath}`

      if (loadStrategy === "full_load_append") {
        const latestDir = `${basePath}/latest.${output.extension}`
        const latestFile = `${latestDir}/${crypto.randomUUID()}.${output.extension}`

        // Step 1: List existing latest files BEFORE upload
        const oldLatestKeys = await storage.listPrefix(`${latestDir}/`)

        // Step 2: Upload both files (latest + all)
        await storage.upload(output.buffer, latestFile, {
          contentType: output.contentType,
        })
        await storage.upload(output.buffer, allPath, {
          contentType: output.contentType,
        })

        // Step 3: Recreate table pair (safe DDL via shadow pattern)
        const latestDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: `${table.tableName}_latest`,
          externalLocation: hiveManager.buildExternalLocation(`${latestDir}/`),
          columns,
        }
        const allDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: `${table.tableName}_all`,
          externalLocation: hiveManager.buildExternalLocation(
            `${basePath}/all.${output.extension}/`
          ),
          columns,
        }
        try {
          await hiveManager.recreateTablePair(
            latestDef,
            allDef,
            tableManagerOptions
          )
        } catch (error) {
          // Keep the new latest file out of the directory the old table still
          // reads, and keep the failed write out of the history, so a retry
          // does not append it twice.
          await removeQuietly(storage, [latestFile, allPath])
          throw error
        }

        // Step 4: Delete old latest files ONLY after DDL succeeded
        await deleteOldFiles(storage, oldLatestKeys)
      } else {
        // append
        await storage.upload(output.buffer, allPath, {
          contentType: output.contentType,
        })

        const tableDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: table.tableName,
          externalLocation: hiveManager.buildExternalLocation(
            `${basePath}/all.${output.extension}/`
          ),
          columns,
        }
        await hiveManager.recreateTable(tableDef, tableManagerOptions)
      }
      break
    }

    case "custom": {
      const { segments } = partitioning
      // Checked before anything is serialized or uploaded.
      const partitioned = partitionedTableColumns(columns, segments)
      const output = await serializer.serialize(
        effectiveRecords,
        effectiveSchema
      )
      const groups = groupRecordsByCustomPartition(
        effectiveRecords,
        segments,
        output.extension,
        partitioned.partitionColumns
      )

      // Files written by this call, removed again when an upload fails or a
      // full_load_append fails at the DDL step.
      const allPaths: string[] = []
      const latestDir = `${basePath}/latest.${output.extension}`
      const latestFile = `${latestDir}/${crypto.randomUUID()}.${output.extension}`
      let oldLatestKeys: string[] = []
      try {
        for (const [partPath, groupRecords] of groups) {
          const groupOutput = await serializer.serialize(
            groupRecords,
            effectiveSchema
          )
          const allPath = `${basePath}/all.${output.extension}/${partPath}`
          await storage.upload(groupOutput.buffer, allPath, {
            contentType: groupOutput.contentType,
          })
          allPaths.push(allPath)
        }

        if (loadStrategy === "full_load_append") {
          const latestOutput = await serializer.serialize(
            effectiveRecords,
            effectiveSchema
          )

          // Step 1: List existing latest files BEFORE upload
          oldLatestKeys = await storage.listPrefix(`${latestDir}/`)

          // Step 2: Upload latest file
          await storage.upload(latestOutput.buffer, latestFile, {
            contentType: latestOutput.contentType,
          })
        }
      } catch (error) {
        await removeUploadedFiles(storage, allPaths, error)
        throw error
      }

      if (loadStrategy === "full_load_append") {
        // Step 3: Recreate table pair (safe DDL via shadow pattern)
        const latestDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: `${table.tableName}_latest`,
          externalLocation: hiveManager.buildExternalLocation(`${latestDir}/`),
          columns,
        }
        // Only the history is partitioned; latest holds one flat file.
        const allDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: `${table.tableName}_all`,
          externalLocation: hiveManager.buildExternalLocation(
            `${basePath}/all.${output.extension}/`
          ),
          columns: partitioned.columns,
          partitionColumns: partitioned.partitionColumns,
        }
        try {
          await hiveManager.recreateTablePair(
            latestDef,
            allDef,
            tableManagerOptions
          )
        } catch (error) {
          // Keep the new latest file out of the directory the old table still
          // reads, and keep the failed write out of the history, so a retry
          // does not append it twice.
          await removeQuietly(storage, [latestFile, ...allPaths])
          throw error
        }

        // Step 4: Delete old latest files ONLY after DDL succeeded
        await deleteOldFiles(storage, oldLatestKeys)
      } else {
        // append
        const tableDef: ManagedTableDefinition = {
          catalog: table.catalog,
          schema: table.schema,
          tableName: table.tableName,
          externalLocation: hiveManager.buildExternalLocation(
            `${basePath}/all.${output.extension}/`
          ),
          columns: partitioned.columns,
          partitionColumns: partitioned.partitionColumns,
        }
        await hiveManager.recreateTable(tableDef, tableManagerOptions)
      }
      break
    }

    default: {
      const _exhaustive: never = partitioning.mode
      throw new Error(`Unhandled partitioning mode: ${String(_exhaustive)}`)
    }
  }
}

/**
 * Best-effort removal of the files uploaded by a failed write, so they do not
 * stay next to the old files or in the history. A failed removal never
 * replaces the DDL error the caller is about to rethrow.
 */
async function removeQuietly(
  storage: StorageOperations,
  keys: string[]
): Promise<void> {
  try {
    await storage.deleteKeys(keys)
  } catch {
    // The caller reports the primary failure.
  }
}
/**
 * Removes the files this call already uploaded after a failed upload, and
 * logs it. Nothing is removed when no file was uploaded yet. A failed removal
 * never replaces the upload error the caller is about to rethrow.
 */
async function removeUploadedFiles(
  storage: StorageOperations,
  keys: string[],
  cause: unknown
): Promise<void> {
  if (keys.length === 0) {
    return
  }
  const reason = cause instanceof Error ? cause.message : String(cause)
  // eslint-disable-next-line no-console
  console.warn(
    `Upload failed (${reason}); removing ${keys.length} file(s) already uploaded by this write: ${keys.join(", ")}`
  )
  await removeQuietly(storage, keys)
}

/**
 * Deletes the old files after the DDL succeeded. A failed delete is retried
 * once. When the retry fails too, the write is already committed, so it is
 * logged with the leftover files and thrown as a `cleanup`
 * {@link WritePipelineError}.
 *
 * @throws {WritePipelineError} with phase `cleanup` when both deletes fail.
 */
async function deleteOldFiles(
  storage: StorageOperations,
  keys: string[]
): Promise<void> {
  if (keys.length === 0) {
    return
  }
  try {
    await storage.deleteKeys(keys)
    return
  } catch {
    // Retry once below.
  }
  try {
    await storage.deleteKeys(keys)
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(
      `Write committed, but the old files could not be removed. Until the next successful write, the table also serves their rows. Leftover files: ${keys.join(", ")}`
    )
    throw new WritePipelineError("cleanup", error)
  }
}

interface StrategyContext {
  storage: StorageOperations
  hiveManager: TableManager
  buffer: Uint8Array
  extension: string
  contentType?: string
  basePath: string
  table: { catalog: string; schema: string; tableName: string }
  columns: ManagedTableDefinition["columns"]
  tableManagerOptions?: TableManagerCallOptions
}

/**
 * full_load strategy: list old files → upload new → recreate table → delete old files
 *
 * Not atomic: old and new files share one directory until the old ones are
 * deleted, and the table is recreated by drop and create.
 * Old data is only deleted AFTER the full cycle (upload + DDL) succeeds.
 * If upload or DDL fails, old files are preserved (no data loss) and a new
 * file already uploaded is removed again.
 * Listing before upload captures any orphans from prior failed runs (self-healing).
 */
async function executeFullLoad(ctx: StrategyContext): Promise<void> {
  const {
    storage,
    hiveManager,
    buffer,
    extension,
    contentType,
    basePath,
    table,
    columns,
    tableManagerOptions,
  } = ctx
  const latestDir = `${basePath}/latest.${extension}`
  const latestFile = `${latestDir}/${crypto.randomUUID()}.${extension}`

  // Step 1: List existing files BEFORE upload (captures orphans from prior failed runs)
  const oldKeys = await storage.listPrefix(`${latestDir}/`)

  // Step 2: Upload new file (coexists with old files briefly)
  await storage.upload(buffer, latestFile, { contentType })

  // Step 3: Recreate Hive table pointing to latest.<ext>/ directory
  const tableDefinition: ManagedTableDefinition = {
    catalog: table.catalog,
    schema: table.schema,
    tableName: table.tableName,
    externalLocation: hiveManager.buildExternalLocation(`${latestDir}/`),
    columns,
  }

  try {
    await hiveManager.recreateTable(tableDefinition, tableManagerOptions)
  } catch (error) {
    // Remove the new file so it does not sit next to the old ones and show up
    // as duplicates; the old files stay in place.
    await removeQuietly(storage, [latestFile])
    throw error
  }

  // Step 4: Delete old files ONLY after DDL succeeded
  await deleteOldFiles(storage, oldKeys)
}
