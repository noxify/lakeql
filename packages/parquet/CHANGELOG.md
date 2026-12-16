## @lakeql/parquet@3.0.0-canary.1 (canary)

### Writing Decimal fields

The write paths keep decimals exact. The JSON Schema of a decimal is `{ "type": "string", "format": "decimal", "precision": p, "scale": s }`, and `generateJsonSchema` and `fieldPrimitiveToJsonSchema` return a string with `format: "decimal"` instead of `number`. Parquet writes `DECIMAL(p, s)` on `INT32`, `INT64` or `FIXED_LEN_BYTE_ARRAY` by precision, up to 38 digits, with the unscaled value as a `bigint`. `ColumnTypeNode` has the leaf `{ kind: "decimal", precision, scale }`; code that tests `type.kind !== "scalar"` to find nested columns must treat `decimal` as a leaf. The Trino insert renders a typed `CAST` after checking the digits, the ClickHouse insert accepts `DecimalValue`, and a value with too many fraction or integer digits is an error, never rounded. Partitioning by a `Decimal` column writes the text padded to the scale (`price=12.50`); `generateCustomPartitionPath` and `groupRecordsByCustomPartition` of `@lakeql/storage` take an optional last parameter `partitionColumns`, and without it a `DecimalValue` is rejected as before. Changing a field from `Float` to `Decimal` on a table that LakeQL writes is a schema change of the table (Hive does not read `DOUBLE` as `decimal`): migrate the data or rebuild the table.

### Maps, arrays and writes with 64-bit integers

Map values and array items of type `BigInt` are exact strings, and a `BigInt` map key stays a string instead of being rounded by `Number()`. In the `object` map form, every `bigint` value is a string, so `JSON.stringify` does not fail. An `UnsignedInteger` map key is read back as a number and fails when it is above 2^53-1. The Parquet writer rejects an integer outside -2^63 to 2^63-1 with an error that names the column. Mutation inputs of `BigInt` fields take the `BigInt` scalar instead of `Int`.

## @lakeql/parquet@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/parquet@2.0.0

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Strict value coercion with column-named errors

A write no longer changes a value silently. An `integer` column takes a safe integer, a `bigint` or a decimal integer string; an `object` column takes a plain object; an `array` column takes an array. Anything else (for example `""`, `true`, `"0x10"`, `" 12 "`, `[5]` or a string for an object column) now throws a `DataSourceValidationError`, which the API returns as a 400. The error names the column path, and `transformRows` adds the row index. Inputs that worked by accident before now fail.

`JsonSchema.required` is documented: a required property whose type also lists `"null"` is still an OPTIONAL column.

### One date-time rule for Parquet writes and Trino inserts

Date-time strings are now parsed as strict ISO 8601, the same way partition paths already are. A datetime without an offset is read as UTC, so the stored value no longer depends on the server time zone. An impossible day such as `2026-02-30`, or a string that is not ISO 8601 (`"1"`, `"Mar 5"`, `"2026-01-01 00:00:00"`), is rejected with a `DataSourceValidationError` that names the column, instead of being rolled over or guessed.

A `Date` value in a `format: "date"` column is now written as `YYYY-MM-DD` in UTC instead of failing the whole write.

`@lakeql/parquet` now exports `parseISODate` and depends on `@lakeql/datasource`.

### Lone surrogates and non-primitive partition values are rejected

A string with a lone surrogate (for example `"\ud800"`) is now rejected with a 400 `DataSourceValidationError` that names the column, instead of being stored as U+FFFD. The same check applies to partition values, where two different values used to share one directory.

A partition value that is not a string, number, `bigint` or boolean (an array, an object, or a `Date` for a segment without a date component) is rejected with a `PartitionFieldError` with reason `invalid_value`. Date components are unchanged.

## @lakeql/parquet@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/parquet@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/parquet@0.2.5

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/parquet

## 0.2.4

### Patch Changes

- bfcca1a: update dependencies

## 0.2.3

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3

## 0.2.2

### Patch Changes

- 5c3c967: update dependencies

## 0.2.1

### Patch Changes

- d904088: Add package README with description, installation instructions, and documentation link.

## 0.2.0

### Minor Changes

- c30f3d9: Add `@lakeql/parquet` package for JSON Schema to Parquet conversion and writing.
  - `jsonSchemaToParquetSchema` — converts JSON Schema definitions to hyparquet-compatible `SchemaElement[]` with full type mapping (string, integer, number, boolean, date-time, nested objects, arrays)
  - `recordsToColumnar` — transforms row-oriented records into columnar format with type conversions (DateTime→Date, Integer→BigInt)
  - `writeParquet` — orchestrates schema conversion, columnar transformation, and binary serialization via hyparquet-writer
