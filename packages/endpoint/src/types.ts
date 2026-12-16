import type {
  DatePartitioningComponent,
  FieldOptions,
  FieldValidation,
  MutationConfig,
  PartitioningComponent,
  PrimitiveType,
} from "@lakeql/schema-generator/endpoint-schema"

/**
 * Field options as written in code. Identical to the JSON `options`, except
 * that `validations` is a readonly array, so the `const` type parameter of
 * `defineEndpoint` can keep literal field types without making inference fail
 * on the readonly tuples it produces.
 */
export interface FieldOptionsInput extends Omit<FieldOptions, "validations"> {
  /** Validation refinements applied to the field in mutation input. */
  validations?: readonly FieldValidation[]
}

/**
 * One field as written in code. The field name is the key of the surrounding
 * {@link FieldsInput} record, so `name` is not allowed here. The optional
 * `column` is the real column name in the data source when it differs from the
 * field name.
 */
export type FieldInput = { name?: never; column?: string } & (
  | { type: PrimitiveType; options?: FieldOptionsInput }
  | { type: "Object"; fields: FieldsInput; options?: FieldOptionsInput }
  | {
      type: "Array"
      /** Marks the field as a map; the items are `{ key, value }` objects. */
      map?: true
      items:
        | {
            type: PrimitiveType
            /** The `precision` and `scale` of `Decimal` items. */
            options?: { precision?: number; scale?: number }
          }
        | { type: "Object"; fields: FieldsInput }
      options?: FieldOptionsInput
    }
)

/**
 * The fields of an endpoint, or of an `Object` field, keyed by field name.
 * Key order is the field order of the resulting definition.
 */
export type FieldsInput = Record<string, FieldInput>

type KeysOfType<F, T extends string> = {
  [K in keyof F & string]: F[K] extends { type: T } ? K : never
}[keyof F & string]

/**
 * One typed partition segment over the root fields `F`: a bare name of a field
 * that is not an `Object`, `Array`, `Date` or `DateTime` field, `<name>:<c>`
 * for a `DateTime` field (any {@link PartitioningComponent}), or `<name>:<c>`
 * for a `Date` field (`year`, `month` or `day`).
 *
 * For the unspecific `FieldsInput` (for example in a JSDoc `@type` comment)
 * this is `string`, so names are not checked.
 *
 * @template F - The root fields of the endpoint.
 */
export type PartitionSegment<F extends FieldsInput> =
  | Exclude<
      keyof F & string,
      KeysOfType<F, "Object" | "Array" | "Date" | "DateTime">
    >
  | `${KeysOfType<F, "Date">}:${DatePartitioningComponent}`
  | `${KeysOfType<F, "DateTime">}:${PartitioningComponent}`

/**
 * The mutation configuration as written in code. Like the JSON mutation, except
 * that `partitioning` is `false` or a non-empty array of typed segments.
 *
 * @template F - The root fields of the endpoint.
 */
export type MutationInput<F extends FieldsInput = FieldsInput> = Omit<
  MutationConfig,
  "partitioning"
> & {
  /** `false` for a flat layout, or the segments joined with `/`. */
  partitioning?:
    | false
    | readonly [NoInfer<PartitionSegment<F>>, ...NoInfer<PartitionSegment<F>>[]]
}

/**
 * The input of `defineEndpoint`: the JSON definition without `version`, with
 * `fields` as a record keyed by field name and `partitioning` as an array.
 *
 * @template F - The root fields of the endpoint.
 */
export interface EndpointInput<F extends FieldsInput = FieldsInput> {
  /** Name of the configured data source. Generation uses `"default"` when omitted. */
  dataSource?: string
  /** Catalog of the table. */
  catalog: string
  /** Schema of the table. */
  schema: string
  /** Name of the table. */
  tableName: string
  /** The fields, keyed by field name, in field order. */
  fields: F
  /** `false` or the mutation configuration. */
  mutation?: false | MutationInput<F>
}
