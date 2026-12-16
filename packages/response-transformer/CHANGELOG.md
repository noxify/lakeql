## @lakeql/response-transformer@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

### Exact reading of 64-bit integers

`@lakeql/trino-client` reads each response with a JSON reader that uses the source text of every number, so a `bigint` above 2^53 is returned exactly as a JavaScript `bigint` instead of being rounded without an error. The package now requires Node.js 24 or newer (`engines.node`) and throws a clear error on a runtime without `JSON.parse` source text access. The ClickHouse adapter no longer throws for an integer above 2^53; it returns a `bigint`. The response transformer makes the value match the field type: a `BigInt` field is a string, an `UnsignedInteger` field a number, a `Float` field is rounded, and an `Integer` field fails with an error that names the field and points to `lakeql pull`.

### Exact decimals on the read path

ClickHouse sets `output_format_json_quote_decimals`, so decimals arrive as exact strings. Fabric selects each `Decimal` column as text under the alias `__lakeql_d_<column>` through the new optional `QueryDialect.decimalToText`, and the response normalizer (`textAliasPrefix`) renames it back; a sort field keeps its raw column for `ORDER BY`. Trino needs no change. The response transformer checks decimal text and fills it up to the scale, rejects a number or `bigint` in a `Decimal` field, turns decimal text in a `Float` field into a number and rejects decimal text with a fraction in an `Integer` field. A ClickHouse map in the `object` form (the adapter default) that holds `Decimal` values delivers text instead of numbers without a `pull`; the text is not padded to the scale (`"1.5"`, not `"1.50"`). Use the `entries` form for typed, padded values. The Fabric path is not verified against a real Fabric yet.

### Maps, arrays and writes with 64-bit integers

Map values and array items of type `BigInt` are exact strings, and a `BigInt` map key stays a string instead of being rounded by `Number()`. In the `object` map form, every `bigint` value is a string, so `JSON.stringify` does not fail. An `UnsignedInteger` map key is read back as a number and fails when it is above 2^53-1. The Parquet writer rejects an integer outside -2^63 to 2^63-1 with an error that names the column. Mutation inputs of `BigInt` fields take the `BigInt` scalar instead of `Int`.

## @lakeql/response-transformer@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/response-transformer@2.0.0

### Paging bounds and limit configuration are checked

`validatePaging` now rejects a `page` that is not a safe integer, or whose offset `(page - 1) * perPage` is not a safe integer, and throws a `RangeError` for a `maxPerPage` that is not a positive safe integer instead of turning the cap off. `createSqlReadStrategy` checks `defaultPerPage` and `readValidation.maxPerPage` when it is created and rejects a `totalCount` from the normalizer that is not a non-negative safe integer. The Trino dialect `pagination` rejects a limit or offset that is not a non-negative safe integer, and the CTE response normalizer rejects a total record count above `Number.MAX_SAFE_INTEGER`.

### LakeQL 2.0: Field Names and Column Names Are Separate

A field's `name` is always a valid API name. An optional `column` holds the real column name in the data source when it differs. The effective column is `column ?? name`, and every access to the data source uses it: reads, writes, partitioning, auto-fill companions (`<column>_year`, `<column>_month`) and table creation. Storage layouts of existing tables do not change. `column` is accepted on every field at every level, also on the fields of `Object` and `Array`-of-`Object` fields.

The rules for a definition:

- `name` matches `^(?!__)[a-zA-Z_][a-zA-Z0-9_]{0,127}$`. It has up to 128 characters (was 64), and a leading `__` is rejected.
- `column` is non-empty, has up to 128 characters and no control characters, and is not `__lakeql_record_present` or `__lakeql_total_records` (compared case-insensitively).
- Names are unique per level, and so are effective columns, including auto-fill companions. A column collision reports the `duplicate_column` issue, compared case-insensitively. The CLI error `ENDPOINT_DUPLICATE_FIELDS` carries its own detail line for it.
- An auto-fill field's name and effective column have up to 122 characters, so its companions stay within 128.

### Reads and Writes of Transformed and Nested Columns

A field whose API name differs from its column resolved to `null` on read and was written as `null`. It reads and writes correctly now, at the root and in nested `Object` and `Array`-of-`Object` fields. Required and read-only options apply to such fields. Mutation input is validated with API names before it is mapped to columns.

Sorting, filtering and date conversion quote every column reference, so columns with `.`, spaces, `-` or `"` work. Partition directories use the column name.

The Trino adapter delivers nested `ROW` values as objects keyed by field name. A `DateTime` inside an `Object` or an `Array` reads as an ISO 8601 UTC value with millisecond precision, the same form a top-level `DateTime` field returns.

### Changes for Adapter Authors and Package Users

- `DataSourceReadInput.fields` and `ResponseNormalizationInput.fields` (`EndpointFieldNode[]`) replace `transformFields` and `dateFields`. Select, filter and sort names are API names. They resolve to columns through the map.
- `QueryDialect.toUnixTimestamp(column)` takes a column and quotes it in every dialect.
- `QueryProps.parameters` carries the bind values of a compiled query, in placeholder order. An adapter binds them and never splices them into the statement text. `@lakeql/fabric-client` accepts the same `parameters` and binds them as TDS request parameters; the Trino dialect compiles `?` placeholders.
- Adapters deliver nested values as objects keyed by field name. Lookups from a stored name to its field node are case-insensitive.
- `ColumnTypeNode` (a closed set of scalar types, arrays and rows) replaces string column types in DDL. `ManagedTableDefinition.columns[].type` in `@lakeql/storage` is a `ColumnTypeNode`, and the Trino adapter renders it with quoted field names. A nested column name with `-` fails before any upload, because the Hive metastore rejects it.
- `jsonSchemaToColumns` moved from `@lakeql/storage` to `@lakeql/datasource`, next to `ColumnTypeNode`, together with the `ColumnSchema` and `ColumnDefinition` types. `@lakeql/storage` does not export it anymore.
- The partitioning of the storage write config is a list of `{ column, component? }` segments instead of a string. The Trino storage strategy rejects the old string form.
- `generateModel` in `@lakeql/schema-generator` takes the definition fields plus the JSON Schema fragment of each level. `sanitizeFieldName` and `ensureUniqueFieldName` moved to `@lakeql/schema-generator/field-name`.
- `generateJsonSchemaFromFields` keys its properties by the effective column.
- `@lakeql/schema-generator/hive-table` is removed.
- `@lakeql/endpoint` exports `endpointFieldMap`, `endpointJsonSchema` and `toColumns`.
- In `@lakeql/trino-client`, `ClientTypeSignatureParameter` has the wire shape: `kind` is `TYPE`, `NAMED_TYPE` or `LONG`, and the payload is in `value`. `ClientNamedTypeSignature` describes a named row field.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Keep API names such as `__proto__` as keys of the result

`transformRecords` now defines each result field as an own property. Before, a field map node named `__proto__` silently lost its value, and an object value under that name replaced the prototype of the result record. Endpoint definitions already reject the name, so this only affected field maps built by hand.

### `transformRecords` keeps every value that is not a plain object

Where the schema expects an object, `transformRecords` rebuilt a `Date`, a `Map` or a class instance as an object of `null` fields. It now keeps any value that is not a plain object as it is, like it already did for a scalar or an array. An object made by a literal, by JSON or by `Object.create(null)` is still transformed.

### `transformRecords` rejects keys that differ only in case

When a record has no key that matches a column exactly and several keys that differ from it only in case, the result depended on the order of the keys. It now throws an `Error` in the style of the other adapter response errors, `Malformed adapter response: column "name" matches several keys that differ only in case: "NAME", "Name"`. The endpoint validator already rejects columns that differ only in case, so only a malformed adapter response is affected. An exact match still wins.

### Out-of-range dates in a response become `null` on purpose

A `DateTime` value outside the range of a JavaScript `Date` (more than 8.64e15 milliseconds from the epoch) is now returned as `null` by the response normalizer. Before, the oversized number was passed on and the scalar turned it into `null` later. The API result is the same, and one such stored value still does not fail the response.

## @lakeql/response-transformer@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/response-transformer@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/response-transformer@0.1.7

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/response-transformer

## 0.1.6

### Patch Changes

- eff63b4: update dependencies

## 0.1.5

### Patch Changes

- bfcca1a: update dependencies

## 0.1.4

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3

## 0.1.3

### Patch Changes

- 5c3c967: update dependencies

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- 2432512: Extract inline parameter types into named exported interfaces with JSDoc for improved API reference documentation

## 0.1.1

### Patch Changes

- 974e04d: Add package README files

## 0.1.0

### Minor Changes

- 12dd6ae: initial release
