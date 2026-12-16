## @lakeql/adapter-fabric@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

### BigInt and UnsignedInteger field types

`PrimitiveType` has two new values, `BigInt` and `UnsignedInteger`. After `lakeql pull`, Trino and Fabric `bigint` and ClickHouse `Int64`, `Int128`, `Int256`, `UInt64`, `UInt128` and `UInt256` are `BigInt` fields, and ClickHouse `UInt32` is an `UnsignedInteger` field. Integer types that fit 32 bits stay `Integer`. The GraphQL scalar of an affected field changes from `Int` to `BigInt` or `UnsignedInt`, and its filter type changes from `IntFieldComparison` to `BigIntFieldComparison` or `UnsignedIntFieldComparison`. Update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need two new cases. Endpoint files keep `Integer` until you run `lakeql pull` again. This replaces the `Integer` mapping of ClickHouse `Int64` to `Int256`.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Exact filter values for 64-bit integers

A `BigInt` filter value stays a JavaScript `bigint` up to the adapter. Trino sends `CAST(<digits> AS bigint)`, Fabric binds the decimal string and compares `cast(@n as bigint)`, and ClickHouse binds `Int128`, `Int256` or `UInt256` by the size of the value. A value outside the integer range of the data source fails before the query runs. A `number` value (`Int`, `UnsignedInt`) is bound as before. Clients that used `IntFieldComparison` as a variable type for a field that is now `BigInt` must use `BigIntFieldComparison`.

### Decimal scalar with string output

`@lakeql/api` registers a `Decimal` scalar. A `Decimal` field is always a string with the scale of its column in the response (`"12.50"`), so a client never sees a rounded number. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits. The resolver receives a `DecimalValue`, a new export of `@lakeql/datasource`. A longer number, a number with an exponent and any text that is not a plain decimal are rejected. Clients must read the value with `Number(value)` or a decimal library, and a code generator must map `Decimal` to `string`. Mutation fields take `Decimal` instead of `Float`. Filters use `DecimalFieldComparison`. Each adapter binds a filter value as text with a cast, never as a number: Trino renders `DECIMAL '<text>'`, Fabric casts the text to `decimal(P,S)`, ClickHouse binds `Decimal(P, S)`. A custom adapter that binds query values must handle `DecimalValue` (use `DecimalValue.is`).

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

### Exact decimals on the read path

ClickHouse sets `output_format_json_quote_decimals`, so decimals arrive as exact strings. Fabric selects each `Decimal` column as text under the alias `__lakeql_d_<column>` through the new optional `QueryDialect.decimalToText`, and the response normalizer (`textAliasPrefix`) renames it back; a sort field keeps its raw column for `ORDER BY`. Trino needs no change. The response transformer checks decimal text and fills it up to the scale, rejects a number or `bigint` in a `Decimal` field, turns decimal text in a `Float` field into a number and rejects decimal text with a fraction in an `Integer` field. A ClickHouse map in the `object` form (the adapter default) that holds `Decimal` values delivers text instead of numbers without a `pull`; the text is not padded to the scale (`"1.5"`, not `"1.50"`). Use the `entries` form for typed, padded values. The Fabric path is not verified against a real Fabric yet.

## @lakeql/adapter-fabric@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/adapter-fabric@2.0.0

### Upgrading from 1.x

Endpoint definitions have no automatic migration. Work through these steps for each project:

- Install `@lakeql/endpoint` in the project, because generated code imports it at runtime. Projects scaffolded with create-app 2.0 include it.
- For every custom `endpoint.json`, set `"version": "2.0"`. Definitions with `"1.0"` are rejected.
- Replace `partitioning: true` with a `DateTime` field that has `options.autoFill: "write_timestamp"` (for example `load_timestamp`) and a partition string such as `load_timestamp:year/load_timestamp:month/load_timestamp:day`, or set `partitioning` to `false`.
- Remove `mutation.partitioningFormat`, and write the date granularity as components in `partitioning`, for example `event:year/event:month`. A `Date` or `DateTime` segment always needs a component.
- For endpoints whose data source uses `writeConfig.strategy: "insert"`, set `mutation.writeMethod: "insert"` and remove `basePath`. Without it, the endpoint defaults to `storage` and every write fails with a mismatch error.
- Regenerate every endpoint folder. Run `pull` again for pulled tables. For custom endpoints, copy the old `endpoint.json` out of the generated folder first, because `create-endpoint` replaces the folder together with any input file inside it. Migrate the copy with the steps above, because a 1.x file with `"version": "1.0"` is rejected. Then run `create-endpoint --from-file` on the copy and keep it outside the generated folder. Generated folders contain only `endpoint.ts` afterwards.
- Update GraphQL clients:
  - Custom fields with underscores at the edges keep their names (`_id`, `value_`, `order__line` instead of `id`, `value`, `order_line`).
  - Nested types below the first level are named by path (`<Root>_Shipping_Geo` instead of `<Root>_Geo`).
- Recreate tables that the Trino insert method created with `autoCreateTable` in 1.x when the endpoint has `Object` or `Array` fields, because those columns are `VARCHAR`.
- Move code that imports removed or moved package exports to their replacements, listed under "Changes for Adapter Authors and Package Users".

### Filtered Reads Work on Trino and Fabric

A query with a filter value no longer fails. Filter values were dropped before the query reached the engine, so Trino answered with `SYNTAX_ERROR` and Fabric with an undeclared variable. They are sent as bind parameters now: Fabric binds them as TDS request parameters, and Trino runs the statement as `EXECUTE IMMEDIATE ... USING` with type-aware literals. Values are never spliced into the statement text.

### Sorting Is Honoured

Rows came back in the order the engine joined them, not in the requested `sorting`. The outer select of the read query orders by the same columns now, and a sort field that is not selected can still be sorted by.

### DateTime Values on the Trino Insert Write Method

The insert write method writes a `DateTime` value as a `TIMESTAMP` literal. It sent the ISO string as text before, which Trino rejected with `TYPE_MISMATCH`. A value that is not a valid date-time fails with a message that names the column.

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

### `like` escapes the pattern characters of the target backend

`QueryDialect` has a new optional member, `likePatternCharacters`, the characters that `LIKE` reads as pattern syntax on the backend. The query builder escapes them in a `like`, `notLike`, `startsWith` or `endsWith` value together with `\`, and it defaults to `%` and `_`, so dialects that do not set it behave as before. `getFieldQuery` takes an optional `dialect` for it.

The Fabric dialect declares `[` too. T-SQL reads `[...]` in a pattern as a character class, so `like: "[a]"` used to match the text `a` and not `[a]`. It now matches the text as written. Trino keeps escaping only `%`, `_` and `\`, because it rejects an escape character before anything else.

### Fix paging from the second page on

A query for page 2 or later no longer carries two `OFFSET` clauses, which T-SQL rejects. The offset is written once, and the first page still starts with `OFFSET 0 ROWS`.

### Reject a missing or empty `sorting`

A SQL read with a missing or empty `sorting` now fails with a 400 `DataSourceValidationError` (`field: "sorting"`) before any query is built. T-SQL cannot page without `ORDER BY`, and unsorted pages are not stable on any backend. This also applies to Trino: a client that sent `sorting: []` used to get unsorted pages and now gets a 400.

### Reject control characters in Trino string values with a 400

A string value with a control character (for example a newline or tab) in a read filter or an insert write on a Trino data source no longer fails with a 500 "Unexpected error". The request is now rejected with a 400 that names the field, because Trino receives values as SQL literals. The new `rejectControlCharsInValue` helper in `@lakeql/datasource` raises this error.

Fabric binds every filter value as a parameter, so a Fabric read filter accepts such values and matches them, for example a description that contains line breaks. A query dialect declares this with the new optional `bindsStringValues` flag of `QueryDialect`; without it, the query builder rejects control characters in filter values.

### Remove `TypeMapper.toEngineType`

`TypeMapper` maps engine types to LakeQL primitive types only. `toEngineType` is removed from the interface, from `trinoTypeMapper` and from `fabricTypeMapper`, and `createTypeMapper` no longer takes a `toEngine` table. No LakeQL package called `toEngineType`, and the Trino adapter builds its DDL types from the column type tree instead. A custom adapter that implements `TypeMapper` can drop its `toEngineType` method, and a `createTypeMapper` call drops its `toEngine` argument.

### Read Fabric dates after 2038, with milliseconds

Date and timestamp columns on Fabric are converted to epoch seconds with `DATEDIFF_BIG(MILLISECOND, ...) / 1000.0`. Values after 2038 no longer fail with an arithmetic overflow error, and the whole range from year 1 to 9999 works. The value keeps milliseconds, as on Trino, instead of whole seconds, so rows within the same second no longer tie when a query sorts by a date field. Microseconds are still cut.

The `toUnixTimestamp` contract of `QueryDialect` now states that the expression must reach the response as a JavaScript number, because a driver may return a 64-bit integer as a string.

## @lakeql/adapter-fabric@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/adapter-fabric@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
