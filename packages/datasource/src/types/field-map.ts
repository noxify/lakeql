import type { PrimitiveType } from "./type-mapper"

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
  /**
   * Child nodes of an `Object` field, or of an `Array` field whose items are
   * objects. Absent for primitive fields and arrays of primitives.
   */
  children?: EndpointFieldNode[]
}
