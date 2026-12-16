import {
  DEFAULT_MAP_FORMAT,
  deriveAutoFillColumns,
  effectiveColumn,
} from "@lakeql/schema-generator/endpoint-schema"
import type {
  EndpointDefinitionFormat,
  EndpointFieldNode,
  FieldDefinition,
} from "@lakeql/schema-generator/endpoint-schema"

/** The child field definitions of an `Object` field or an `Array` of objects. */
function childDefinitions(
  field: FieldDefinition
): FieldDefinition[] | undefined {
  if (field.type === "Object") {
    return field.fields
  }
  if (field.type === "Array" && field.items?.type === "Object") {
    return field.items.fields
  }
  return undefined
}

function toNodes(fields: readonly FieldDefinition[]): EndpointFieldNode[] {
  return fields.map((field) => {
    const node: EndpointFieldNode = {
      name: field.name,
      column: effectiveColumn(field),
      type: field.type,
    }
    if (field.type === "Decimal") {
      const { precision, scale } = field.options ?? {}
      if (precision !== undefined && scale !== undefined) {
        node.precision = precision
        node.scale = scale
      }
    }
    if (field.map === true) {
      const format = field.options?.mapFormat ?? DEFAULT_MAP_FORMAT
      node.map = format
      // The `object` form is one opaque JSON object: no child nodes.
      if (format === "object") {
        return node
      }
    }
    const children = childDefinitions(field)
    if (children !== undefined) {
      node.children = toNodes(children)
    }
    return node
  })
}

/**
 * Derives the field map of an endpoint: per nesting level, each field's API
 * name, effective column, type and children. The root level includes the
 * derived auto-fill companion columns after the declared fields.
 *
 * Read paths select real columns and map results from column to name; write
 * paths map input from name to column. The map holds the same columns as
 * {@link endpointJsonSchema} at every level.
 *
 * @param definition - A valid endpoint definition.
 * @returns The root level of the field map.
 */
export function endpointFieldMap(
  definition: Pick<EndpointDefinitionFormat, "fields">
): EndpointFieldNode[] {
  const { fields } = definition
  return toNodes([
    ...fields,
    ...fields.flatMap((field) => deriveAutoFillColumns(field)),
  ])
}
