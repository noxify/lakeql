import type { JSONType } from "@lakeql/column-parser"
import type { TypeMapper } from "@lakeql/datasource"
import { sanitizeFieldName } from "@lakeql/schema-generator/field-name"

import { ENDPOINT_SCHEMA_VERSION, isReservedFieldName } from "./schema"
import type {
  ArrayItemDefinition,
  EndpointDefinitionFormat,
  FieldDefinition,
} from "./schema"

/**
 * Thrown by {@link columnsToDefinition} when two columns of one level get the
 * same API name after sanitizing. The table cannot be pulled automatically.
 */
export class PullNamingError extends Error {
  /** Always `"PullNamingError"`. */
  override readonly name = "PullNamingError"
}
/**
 * Names a column for the API: `name` is the sanitized column and `column` is
 * set only when it differs. At the top level a name that is a filter group key
 * (`and`, `or`, any case) gets a trailing `_`: the sanitizer never ends a name
 * with `_`, so the new name cannot equal another sanitized column.
 *
 * @param column - The column as it appears in the data source.
 * @param usedNames - Names already used at this level; updated on success.
 * @param topLevel - Whether the column is a top-level field.
 *
 * @throws {PullNamingError} When the name is already used at this level.
 */
function nameColumn(
  column: string,
  usedNames: Map<string, string>,
  topLevel: boolean
): { name: string; column?: string } {
  const sanitized = sanitizeFieldName(column)
  const name =
    topLevel && isReservedFieldName(sanitized) ? `${sanitized}_` : sanitized
  const previous = usedNames.get(name)
  if (previous !== undefined) {
    throw new PullNamingError(
      `Column "${column}" collides with "${previous}" after sanitizing: both become "${name}"; use create-endpoint with an explicit column.`
    )
  }
  usedNames.set(name, column)
  return name === column ? { name } : { name, column }
}
/**
 * Converts a single {@link JSONType} value to a {@link FieldDefinition}.
 *
 * @param naming - The API name and, when different, the column.
 * @param columnType - The parsed column type (primitive string, array, or struct).
 * @param typeMapper - Adapter-specific mapper for primitive engine types.
 */
function jsonTypeToFieldDefinition(
  naming: { name: string; column?: string },
  columnType: JSONType,
  typeMapper: TypeMapper
): FieldDefinition {
  // Primitive: JSONType is a string like "varchar", "timestamp(3)", etc.
  if (typeof columnType === "string") {
    return {
      ...naming,
      type: typeMapper.toPrimitiveType(columnType),
    }
  }

  // Array: JSONType is an array (e.g. ["varchar"] or [{ ... }]).
  if (Array.isArray(columnType)) {
    return {
      ...naming,
      type: "Array",
      items: jsonArrayToItemDefinition(columnType, typeMapper),
    }
  }

  // Object: JSONType is a Record<string, JSONType> representing a struct/row.
  if (typeof columnType === "object" && columnType !== null) {
    return {
      ...naming,
      type: "Object",
      fields: objectToFieldDefinitions(
        columnType as Record<string, JSONType>,
        typeMapper
      ),
    }
  }

  // Fallback for number/boolean JSONType values (unlikely from parseColumns).
  return {
    ...naming,
    type: "String",
  }
}

/**
 * Converts an array column type to an {@link ArrayItemDefinition}.
 *
 * The array is expected to hold exactly one element describing the item type.
 *
 * @param columnType - The array of item types.
 * @param typeMapper - Adapter-specific mapper for primitive engine types.
 */
function jsonArrayToItemDefinition(
  columnType: JSONType[],
  typeMapper: TypeMapper
): ArrayItemDefinition {
  if (columnType.length === 0) {
    return { type: "String" }
  }

  const [itemType] = columnType

  // Array of primitives.
  if (typeof itemType === "string") {
    return { type: typeMapper.toPrimitiveType(itemType) }
  }

  // Array of objects.
  if (
    typeof itemType === "object" &&
    itemType !== null &&
    !Array.isArray(itemType)
  ) {
    return {
      type: "Object",
      fields: objectToFieldDefinitions(
        itemType as Record<string, JSONType>,
        typeMapper
      ),
    }
  }

  return { type: "String" }
}

/**
 * Converts a struct/object column into an array of {@link FieldDefinition}s.
 *
 * @param columns - Map of column name to parsed column type.
 * @param typeMapper - Adapter-specific mapper for primitive engine types.
 * @param topLevel - Whether the columns are the top-level fields of the table.
 * @param stringColumns - Top-level columns whose type could not be parsed;
 *   they become String fields without asking the mapper.
 */
function objectToFieldDefinitions(
  columns: Record<string, JSONType>,
  typeMapper: TypeMapper,
  topLevel = false,
  stringColumns: ReadonlySet<string> = new Set()
): FieldDefinition[] {
  const usedNames = new Map<string, string>()
  return Object.entries(columns).map(([columnName, columnType]) => {
    const naming = nameColumn(columnName, usedNames, topLevel)
    return topLevel && stringColumns.has(columnName)
      ? { ...naming, type: "String" }
      : jsonTypeToFieldDefinition(naming, columnType, typeMapper)
  })
}

/**
 * Converts parsed columns (from `@lakeql/column-parser`) into an
 * {@link EndpointDefinitionFormat}, using an adapter-specific
 * {@link TypeMapper} to map engine primitive types to LakeQL primitives.
 *
 * @param options - Table coordinates, parsed columns, and the type mapper.
 * @param options.tableName - The table name.
 * @param options.catalog - The catalog name.
 * @param options.schema - The schema name.
 * @param options.parsedColumns - Output of `parseColumns()`.
 * @param options.typeMapper - Adapter-specific type mapper (`dataSource.typeMapper`).
 * @param options.dataSource - Configured data-source name the table was pulled
 *   from. Recorded in the definition so regenerating `endpoint.ts` keeps it.
 * @param options.unreadableColumns - Names of columns whose type the parser
 *   could not read; they become String fields.
 * @returns An endpoint definition. Each field's `name` is the column
 *   sanitized for the API; `column` is set only when it differs. The result is
 *   not validated.
 * @throws {PullNamingError} When two columns of one level collide after
 *   sanitizing.
 */
export function columnsToDefinition(options: {
  tableName: string
  catalog: string
  schema: string
  parsedColumns: Record<string, JSONType>
  typeMapper: TypeMapper
  dataSource?: string
  unreadableColumns?: readonly string[]
}): EndpointDefinitionFormat {
  const {
    tableName,
    catalog,
    schema,
    parsedColumns,
    typeMapper,
    dataSource,
    unreadableColumns = [],
  } = options

  return {
    version: ENDPOINT_SCHEMA_VERSION,
    ...(dataSource === undefined ? {} : { dataSource }),
    tableName,
    catalog,
    schema,
    fields: objectToFieldDefinitions(
      parsedColumns,
      typeMapper,
      true,
      new Set(unreadableColumns)
    ),
    mutation: false,
  }
}
