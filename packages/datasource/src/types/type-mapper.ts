/**
 * Adapter-neutral type mapping between engine-specific data types and the
 * canonical LakeQL primitive type system.
 *
 * @module
 */

/**
 * The canonical LakeQL primitive types used across codegen and metadata.
 *
 * This union mirrors `PrimitiveType` in `@lakeql/schema-generator`
 * (the source of truth). It is duplicated here on purpose: this contract
 * package must not depend on an implementation package. Keep the two in sync.
 */
export type PrimitiveType =
  | "String"
  | "Integer"
  | "BigInt"
  | "UnsignedInteger"
  | "Float"
  | "Decimal"
  | "Boolean"
  | "Date"
  | "DateTime"

/**
 * One named field of a {@link ParsedColumnType} `row`.
 */
export interface ParsedRowField {
  /** The field name as the engine reports it. */
  name: string
  /** The type of the field. */
  type: ParsedColumnType
}

/**
 * A column type parsed into an adapter-neutral tree.
 *
 * Leaves are LakeQL {@link PrimitiveType}s: the adapter maps its engine types
 * while it parses, so nothing downstream reads engine syntax. Nullability is
 * not part of the tree.
 *
 * - `primitive`: a scalar leaf. A `Decimal` leaf carries `precision` and
 *   `scale` when the engine type states them.
 * - `array`: a list of one item type.
 * - `row`: named fields in source order (a struct or a named tuple).
 * - `map`: a key type and a value type, both kept.
 * - `unreadable`: a type the adapter cannot represent; the source text is
 *   kept so the caller can warn and fall back to `String`.
 */
export type ParsedColumnType =
  | {
      kind: "primitive"
      type: PrimitiveType
      /**
       * Number of digits of a `Decimal` leaf. Set together with `scale`, and
       * only when `type` is `"Decimal"`; absent when the engine type does not
       * state it.
       */
      precision?: number
      /** Number of fraction digits of a `Decimal` leaf (see `precision`). */
      scale?: number
    }
  | { kind: "array"; item: ParsedColumnType }
  | { kind: "row"; fields: readonly ParsedRowField[] }
  | { kind: "map"; key: ParsedColumnType; value: ParsedColumnType }
  | { kind: "unreadable"; sourceType: string }

/**
 * Maps an adapter's engine-specific data types to LakeQL types.
 *
 * Each adapter provides its own implementation that understands its engine's
 * native type system (Trino, T-SQL, ClickHouse, etc.).
 */
export interface TypeMapper {
  /**
   * Parses an engine-specific type string into a {@link ParsedColumnType}.
   *
   * Implementations SHALL NOT throw: a type they cannot read becomes an
   * `unreadable` node. A scalar engine type without a known mapping falls
   * back to the `String` primitive.
   *
   * @param engineType - The engine-specific type string (e.g. `"varchar(255)"`,
   *   `"nvarchar"`, `"array(bigint)"`, `"Nullable(Int32)"`).
   * @returns The parsed type tree.
   */
  parseColumnType: (engineType: string) => ParsedColumnType
}
