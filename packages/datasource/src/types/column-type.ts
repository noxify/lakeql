/**
 * The closed set of scalar column types a table definition can use. Adapters
 * render them with an exhaustive `switch`, never by interpolating a string.
 */
export type ScalarColumnType =
  | "VARCHAR"
  | "BIGINT"
  | "DOUBLE"
  | "BOOLEAN"
  | "TIMESTAMP(3)"

/**
 * A structured column type for DDL: a scalar, an array of a type, or a row of
 * named fields.
 *
 * Row field names are plain data (the real column names of the endpoint
 * definition); the adapter that renders the tree is responsible for quoting
 * them.
 */
export type ColumnTypeNode =
  | { kind: "scalar"; name: ScalarColumnType }
  | { kind: "array"; item: ColumnTypeNode }
  | { kind: "row"; fields: { name: string; type: ColumnTypeNode }[] }
