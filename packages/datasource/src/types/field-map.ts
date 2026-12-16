import type { PrimitiveType } from "./type-mapper"

/**
 * The GraphQL form of a map column: `"entries"` is a list of `{ key, value }`
 * objects, `"object"` is one JSON object.
 */
export type MapFormat = "entries" | "object"

/**
 * One node of the endpoint field map: how a field's API name relates to its
 * column in the data source, per nesting level.
 *
 * The map is derived from an endpoint definition (`endpointFieldMap` in
 * `@lakeql/endpoint`) and handed to read and write paths, so adapters need no
 * dependency on the endpoint package.
 */
export interface EndpointFieldNode {
  /** API name of the field, as exposed by GraphQL. */
  name: string
  /** Effective column in the data source (`column ?? name` of the definition). */
  column: string
  /** Field type: a primitive, or a container with {@link children}. */
  type: PrimitiveType | "Object" | "Array"
  /** Number of digits of a `Decimal` field; set together with {@link scale}. */
  precision?: number
  /** Number of fraction digits of a `Decimal` field. */
  scale?: number
  /**
   * Child nodes of an `Object` field, or of an `Array` field whose items are
   * objects. Absent for primitive fields and arrays of primitives.
   */
  children?: EndpointFieldNode[]
  /**
   * Set on a map field (an `Array` whose items are `{ key, value }` objects):
   * the GraphQL form the read path converts the engine value to. With
   * `"entries"`, {@link children} holds the `key` and `value` nodes of the
   * items; with `"object"` the value is a plain object and there are no
   * children.
   */
  map?: MapFormat
}
