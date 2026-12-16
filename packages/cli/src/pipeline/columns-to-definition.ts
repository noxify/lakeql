import type { MapFormat, ParsedColumnType } from "@lakeql/datasource"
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
/** The form a map column gets when nothing selects one. */
export const DEFAULT_MAP_FORMAT: MapFormat = "entries"

/** One column of a table with its parsed type. */
export interface ParsedColumn {
  /** The column name as the data source reports it. */
  name: string
  /** The type tree the adapter's type mapper produced. */
  type: ParsedColumnType
}

/** What the conversion needs besides the tree: the map form and the warning sink. */
interface ConversionContext {
  mapFormat: MapFormat
  warn: (message: string) => void
}

/** The path of a nested value for a warning: `column.field`, `column[]`, `column.value`. */
function describePath(path: readonly string[]): string {
  return path.join(".").replaceAll(".[]", "[]")
}

/** The text for a column whose type became a String field. */
function unreadableMessage(
  sourceType: string,
  path: readonly string[]
): string {
  return `cannot read the type "${sourceType}" of column "${describePath(path)}"; the field is generated as String.`
}

/**
 * The `precision` and `scale` options of a `Decimal` leaf, or nothing when the
 * leaf is another type or the engine type did not state them.
 */
function decimalOptions(
  type: Extract<ParsedColumnType, { kind: "primitive" }>
): { options: { precision: number; scale: number } } | undefined {
  if (
    type.type === "Decimal" &&
    type.precision !== undefined &&
    type.scale !== undefined
  ) {
    return { options: { precision: type.precision, scale: type.scale } }
  }
  return undefined
}
/**
 * Converts a parsed type to a {@link FieldDefinition}.
 *
 * A type the tree cannot carry into the endpoint schema becomes a String field
 * and is reported through `context.warn`: an unreadable type, an unsupported
 * map key in the `object` form.
 *
 * @param naming - The API name and, when different, the column.
 * @param type - The parsed column type.
 * @param path - The column path for warnings.
 * @param context - The map form and the warning sink.
 */
function typeToFieldDefinition(
  naming: { name: string; column?: string },
  type: ParsedColumnType,
  path: readonly string[],
  context: ConversionContext
): FieldDefinition {
  switch (type.kind) {
    case "primitive": {
      return { ...naming, type: type.type, ...decimalOptions(type) }
    }
    case "array": {
      return {
        ...naming,
        type: "Array",
        items: typeToItemDefinition(type.item, [...path, "[]"], context),
      }
    }
    case "row": {
      return {
        ...naming,
        type: "Object",
        fields: rowToFieldDefinitions(type.fields, path, context),
      }
    }
    case "map": {
      if (context.mapFormat === "object" && type.key.kind !== "primitive") {
        context.warn(
          `column "${describePath(path)}" is a map whose key is not a scalar value, which the "object" map format cannot hold; the field is generated as String.`
        )
        return { ...naming, type: "String" }
      }
      return {
        ...naming,
        type: "Array",
        map: true,
        items: {
          type: "Object",
          fields: [
            typeToFieldDefinition(
              { name: "key" },
              type.key,
              [...path, "key"],
              context
            ),
            typeToFieldDefinition(
              { name: "value" },
              type.value,
              [...path, "value"],
              context
            ),
          ],
        },
        options: { mapFormat: context.mapFormat },
      }
    }
    case "unreadable": {
      context.warn(unreadableMessage(type.sourceType, path))
      return { ...naming, type: "String" }
    }
    default: {
      const unknownType: never = type
      throw new Error(`Unsupported parsed type: ${JSON.stringify(unknownType)}`)
    }
  }
}

/**
 * Converts the item type of an array to an {@link ArrayItemDefinition}. The
 * endpoint schema holds primitives and objects as items, so an array, a map
 * or an unreadable type as item becomes a String item with a warning.
 */
function typeToItemDefinition(
  item: ParsedColumnType,
  path: readonly string[],
  context: ConversionContext
): ArrayItemDefinition {
  switch (item.kind) {
    case "primitive": {
      return { type: item.type, ...decimalOptions(item) }
    }
    case "row": {
      return {
        type: "Object",
        fields: rowToFieldDefinitions(item.fields, path, context),
      }
    }
    case "array": {
      context.warn(
        `column "${describePath(path.slice(0, -1))}" is an array of arrays; its items are generated as String.`
      )
      return { type: "String" }
    }
    case "map": {
      context.warn(
        `column "${describePath(path.slice(0, -1))}" is an array of maps; its items are generated as String.`
      )
      return { type: "String" }
    }
    case "unreadable": {
      context.warn(unreadableMessage(item.sourceType, path))
      return { type: "String" }
    }
    default: {
      const unknownItem: never = item
      throw new Error(`Unsupported parsed type: ${JSON.stringify(unknownItem)}`)
    }
  }
}

/** Converts the fields of a row to field definitions, in source order. */
function rowToFieldDefinitions(
  fields: readonly { name: string; type: ParsedColumnType }[],
  path: readonly string[],
  context: ConversionContext
): FieldDefinition[] {
  return namedFields(fields, path, context, false)
}

/**
 * Converts columns to field definitions in source order.
 *
 * @param columns - Columns with their parsed types.
 * @param path - The path of the enclosing value, for warnings.
 * @param context - The map form and the warning sink.
 * @param topLevel - Whether the columns are the top-level fields of the table.
 */
function namedFields(
  columns: readonly { name: string; type: ParsedColumnType }[],
  path: readonly string[],
  context: ConversionContext,
  topLevel: boolean
): FieldDefinition[] {
  const usedNames = new Map<string, string>()
  return columns.map((column) => {
    const naming = nameColumn(column.name, usedNames, topLevel)
    return typeToFieldDefinition(
      naming,
      column.type,
      [...path, column.name],
      context
    )
  })
}

/**
 * Converts the parsed columns of a table into an
 * {@link EndpointDefinitionFormat}.
 *
 * The adapter's type mapper has already mapped the engine types to LakeQL
 * types, so the conversion reads no engine syntax. Fields keep the source
 * order of the columns.
 *
 * @param options - Table coordinates and the parsed columns.
 * @param options.tableName - The table name.
 * @param options.catalog - The catalog name.
 * @param options.schema - The schema name.
 * @param options.columns - The columns in source order, with the tree
 *   `dataSource.typeMapper.parseColumnType` returned for each type.
 * @param options.dataSource - Configured data-source name the table was pulled
 *   from. Recorded in the definition so regenerating `endpoint.ts` keeps it.
 * @param options.mapFormat - The GraphQL form of map columns, recorded on each
 *   map field. Defaults to `"entries"`.
 * @param options.onWarning - Called with a message for each column or nested
 *   value that is generated as String instead of its own type.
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
  columns: readonly ParsedColumn[]
  dataSource?: string
  mapFormat?: MapFormat
  onWarning?: (message: string) => void
}): EndpointDefinitionFormat {
  const {
    tableName,
    catalog,
    schema,
    columns,
    dataSource,
    mapFormat = DEFAULT_MAP_FORMAT,
    onWarning,
  } = options
  const context: ConversionContext = {
    mapFormat,
    warn: (message) => onWarning?.(message),
  }
  return {
    version: ENDPOINT_SCHEMA_VERSION,
    ...(dataSource === undefined ? {} : { dataSource }),
    tableName,
    catalog,
    schema,
    fields: namedFields(columns, [], context, true),
    mutation: false,
  }
}
