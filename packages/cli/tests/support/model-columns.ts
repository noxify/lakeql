import { trinoTypeMapper } from "@lakeql/adapter-trino"
import type { ParsedColumnType } from "@lakeql/datasource"

import { columnsToDefinition as convertColumns } from "@/pipeline/columns-to-definition"
import type { EndpointDefinitionFormat } from "@/pipeline/schema"

/**
 * A column type as a plain value: a string is a leaf (Trino text), an array
 * holds the item type and an object holds the fields of a row. The shape the
 * conversion tests used before the adapters parsed their own types.
 */
export type ModelType = string | ModelType[] | { [field: string]: ModelType }

/**
 * Builds the type tree for a {@link ModelType}. Leaves go through the real
 * Trino parser, so a leaf maps like a pulled Trino column.
 */
export function modelToTree(model: ModelType): ParsedColumnType {
  if (typeof model === "string") {
    return trinoTypeMapper.parseColumnType(model)
  }
  if (Array.isArray(model)) {
    const [item] = model
    return {
      kind: "array",
      item:
        item === undefined
          ? { kind: "primitive", type: "String" }
          : modelToTree(item),
    }
  }
  return {
    kind: "row",
    fields: Object.entries(model).map(([name, type]) => ({
      name,
      type: modelToTree(type),
    })),
  }
}

/**
 * Calls `columnsToDefinition` with columns given as a record of
 * {@link ModelType}s. `unreadableColumns` names top-level columns whose type
 * becomes an `unreadable` node.
 */
export function columnsToDefinition(options: {
  tableName: string
  catalog: string
  schema: string
  parsedColumns: Record<string, ModelType>
  dataSource?: string
  unreadableColumns?: readonly string[]
  onWarning?: (message: string) => void
}): EndpointDefinitionFormat {
  const { parsedColumns, unreadableColumns = [], ...rest } = options
  return convertColumns({
    ...rest,
    columns: Object.entries(parsedColumns).map(([name, type]) => ({
      name,
      type: unreadableColumns.includes(name)
        ? {
            kind: "unreadable",
            sourceType: typeof type === "string" ? type : name,
          }
        : modelToTree(type),
    })),
  })
}
