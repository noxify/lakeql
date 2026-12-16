## @lakeql/adapter-trino@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

### BigInt and UnsignedInteger field types

`PrimitiveType` has two new values, `BigInt` and `UnsignedInteger`. After `lakeql pull`, Trino and Fabric `bigint` and ClickHouse `Int64`, `Int128`, `Int256`, `UInt64`, `UInt128` and `UInt256` are `BigInt` fields, and ClickHouse `UInt32` is an `UnsignedInteger` field. Integer types that fit 32 bits stay `Integer`. The GraphQL scalar of an affected field changes from `Int` to `BigInt` or `UnsignedInt`, and its filter type changes from `IntFieldComparison` to `BigIntFieldComparison` or `UnsignedIntFieldComparison`. Update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need two new cases. Endpoint files keep `Integer` until you run `lakeql pull` again. This replaces the `Integer` mapping of ClickHouse `Int64` to `Int256`.

### Writing Decimal fields

The write paths keep decimals exact. The JSON Schema of a decimal is `{ "type": "string", "format": "decimal", "precision": p, "scale": s }`, and `generateJsonSchema` and `fieldPrimitiveToJsonSchema` return a string with `format: "decimal"` instead of `number`. Parquet writes `DECIMAL(p, s)` on `INT32`, `INT64` or `FIXED_LEN_BYTE_ARRAY` by precision, up to 38 digits, with the unscaled value as a `bigint`. `ColumnTypeNode` has the leaf `{ kind: "decimal", precision, scale }`; code that tests `type.kind !== "scalar"` to find nested columns must treat `decimal` as a leaf. The Trino insert renders a typed `CAST` after checking the digits, the ClickHouse insert accepts `DecimalValue`, and a value with too many fraction or integer digits is an error, never rounded. Partitioning by a `Decimal` column writes the text padded to the scale (`price=12.50`); `generateCustomPartitionPath` and `groupRecordsByCustomPartition` of `@lakeql/storage` take an optional last parameter `partitionColumns`, and without it a `DecimalValue` is rejected as before. Changing a field from `Float` to `Decimal` on a table that LakeQL writes is a schema change of the table (Hive does not read `DOUBLE` as `decimal`): migrate the data or rebuild the table.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Exact filter values for 64-bit integers

A `BigInt` filter value stays a JavaScript `bigint` up to the adapter. Trino sends `CAST(<digits> AS bigint)`, Fabric binds the decimal string and compares `cast(@n as bigint)`, and ClickHouse binds `Int128`, `Int256` or `UInt256` by the size of the value. A value outside the integer range of the data source fails before the query runs. A `number` value (`Int`, `UnsignedInt`) is bound as before. Clients that used `IntFieldComparison` as a variable type for a field that is now `BigInt` must use `BigIntFieldComparison`.

### Decimal scalar with string output

`@lakeql/api` registers a `Decimal` scalar. A `Decimal` field is always a string with the scale of its column in the response (`"12.50"`), so a client never sees a rounded number. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits. The resolver receives a `DecimalValue`, a new export of `@lakeql/datasource`. A longer number, a number with an exponent and any text that is not a plain decimal are rejected. Clients must read the value with `Number(value)` or a decimal library, and a code generator must map `Decimal` to `string`. Mutation fields take `Decimal` instead of `Float`. Filters use `DecimalFieldComparison`. Each adapter binds a filter value as text with a cast, never as a number: Trino renders `DECIMAL '<text>'`, Fabric casts the text to `decimal(P,S)`, ClickHouse binds `Decimal(P, S)`. A custom adapter that binds query values must handle `DecimalValue` (use `DecimalValue.is`).

### Exact reading of 64-bit integers

`@lakeql/trino-client` reads each response with a JSON reader that uses the source text of every number, so a `bigint` above 2^53 is returned exactly as a JavaScript `bigint` instead of being rounded without an error. The package now requires Node.js 24 or newer (`engines.node`) and throws a clear error on a runtime without `JSON.parse` source text access. The ClickHouse adapter no longer throws for an integer above 2^53; it returns a `bigint`. The response transformer makes the value match the field type: a `BigInt` field is a string, an `UnsignedInteger` field a number, a `Float` field is rounded, and an `Integer` field fails with an error that names the field and points to `lakeql pull`.

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

## @lakeql/adapter-trino@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/adapter-trino@2.0.0

### More client errors reach the caller with the right status

Errors the caller can fix now reach the client as `BAD_USER_INPUT` with status 400 and their message, instead of a masked 500: Trino write values that do not match their field, rows longer than `maxStatementLength`, missing or invalid partition fields, and queries that select no field inside `nodes`. `handleErrorResponse` passes a `GraphQLError` through unchanged.

### Access denials and failing token resolvers

A Trino `PERMISSION_DENIED` error is now category `auth`, so the client gets `Permission denied` with status 403 instead of `Query failed` with 400. A token or identity resolver that throws leaves the request unauthenticated: protected fields answer 401, and the exact error is logged at `warn`.

### Endpoint Write Method: Storage or Insert

An endpoint's `mutation` block takes an optional `writeMethod`, either `"storage"` or `"insert"`. An absent value means `"storage"`. With `"storage"`, `basePath` is required, and partitioning and auto-fill apply. With `"insert"`, the schema rejects `basePath`, a partition string and auto-fill fields, because the Trino `INSERT INTO` strategy uses none of them. Validation errors inside `mutation` report their exact path, for example `mutation.writeMethod`, instead of a generic `Invalid input` at `mutation`. `@lakeql/schema-generator` exports `flattenEndpointIssues` and `effectiveWriteMethod` for this.

Generated code carries the method into the write config (`DataSourceWriteConfig.writeMethod`). The Trino storage and insert strategies throw before any write when the endpoint's method does not match the data source's `writeConfig.strategy`. The insert strategy also rejects a `basePath`, a partition string or `autoFillFields` in its write config instead of ignoring them. `create-endpoint` shows the method in its summary and generates a resolver that references only the `storageConfig` keys it emits, which fixes a type error for `full_load` endpoints with a partition string.

### Paging bounds and limit configuration are checked

`validatePaging` now rejects a `page` that is not a safe integer, or whose offset `(page - 1) * perPage` is not a safe integer, and throws a `RangeError` for a `maxPerPage` that is not a positive safe integer instead of turning the cap off. `createSqlReadStrategy` checks `defaultPerPage` and `readValidation.maxPerPage` when it is created and rejects a `totalCount` from the normalizer that is not a non-negative safe integer. The Trino dialect `pagination` rejects a limit or offset that is not a non-negative safe integer, and the CTE response normalizer rejects a total record count above `Number.MAX_SAFE_INTEGER`.

### Auto-Fill Fields and Endpoint Schema Version 2.0

Endpoint definitions declare a write timestamp on a field with `options.autoFill: "write_timestamp"`. The field must be a top-level `DateTime` field under an enabled `append` or `full_load_append` mutation with the storage write method. Every write populates it server-side, together with its derived `<column>_year` and `<column>_month` companion columns. The query type and the table expose all three; the mutation input leaves them out. The schema rejects auto-fill on any other field type, on nested fields, with `full_load`, and without an enabled mutation. It rejects partition segments that reference a companion column; use the component form of the primary field (`load_timestamp:year`) instead.

The endpoint schema version is `"2.0"` (`ENDPOINT_SCHEMA_VERSION`, with an `isSupportedVersion` helper). `"1.0"` definitions and `partitioning: true` are rejected, and there is no compatibility shim. The shared helpers `deriveAutoFillColumns`, `autoFillCompanionNames`, `findReservedNameCollisions` and `AUTO_FILL_WRITE_TIMESTAMP` are exported from `@lakeql/schema-generator/endpoint-schema`.

`DataSourceWriteConfig` in `@lakeql/datasource` has an optional `autoFillFields` entry, so adapters forward auto-fill directives to the write pipeline. The write pipeline no longer partitions by an implicit write timestamp. Every `append` and `full_load_append` with `autoFillFields` stamps each named field and its companions from one shared write clock, whether partitioning is on or off; only the partition path depends on `partitioning`. An `append` that partitions over an auto-fill field succeeds although the records do not carry that field, because the field is populated before the records are grouped. `enrichJsonSchemaWithAutoFill` and `injectAutoFillValues` replace `enrichJsonSchemaWithTimestamp` and `injectLoadTimestamp`.

### Partition Segments: Bare Names and Date Components

A bare partition name such as `region` partitions by the raw field value (`region=EU`), for every field type. The mode that turned a bare name into a `year=/month=/day=` path is removed, together with `partitioningFormat`.

`Date` and `DateTime` fields are valid partition segments only with a component, for example `event:year/event:month/event:day`. A `Date` field accepts `year`, `month` and `day` (`datePartitioningComponents`); `hour`, `minute` and `second` need a `DateTime` field. A bare date segment, a component on a non-date field, or a time component on a `Date` field is rejected with a message that names the fix. A definition that still sets `mutation.partitioningFormat` fails validation with a migration hint.

`@lakeql/schema-generator` drops `partitioningFormats`, `PartitioningFormat` and `MutationConfig.partitioningFormat`, and renames `validatePartitioningFormat` to `validatePartitioningString`. `@lakeql/storage` drops `generatePartitionPath`, `groupRecordsByPartition`, `WritePipelineConfig.partitioningFormat` and the `"field"` partition mode. `PartitionMode` is `"disabled" | "custom"`. `@lakeql/datasource`, `@lakeql/file-generator`, the CLI and the Trino write strategy no longer carry `partitioningFormat`.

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

### Nested Values with the Trino Insert Write Method

With `writeMethod: "insert"`, `Object` fields are written as `ROW` columns and `Array` fields as `ARRAY` columns, with the same column types the storage method creates. `autoCreateTable` creates the table with those types. `null` fields, empty arrays and `DateTime` values at any depth are written as typed values.

Every row is checked before the first statement is sent. A value that does not match its field fails the write with the field path, for example `Cannot write meta.label: expected a string, got number`. Before the insert method creates a table, it rejects `-` in a nested column name, the same rule as the storage method. The rule also applies to catalogs that would accept the name.

### Statement Length Limit for Inserts

The insert write config has a `maxStatementLength` option (default 1,000,000 characters, Trino's `query.max-length` default). Batches are split so no statement is longer, and a single row that does not fit fails the write before anything is inserted.

### Tables with VARCHAR Columns from 1.x

`autoCreateTable` in 1.x created `VARCHAR` columns for nested fields, and `CREATE TABLE IF NOT EXISTS` leaves an existing table unchanged. Writing nested values into such a table fails with a message that names the column and both types, instead of Trino's bare `TYPE_MISMATCH`. Recreate the table, or use `full_load`, which creates a new table on every write.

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

### Safer `full_load` failure handling

A failed table recreation in the storage `full_load` and `full_load_append` paths now removes the newly uploaded files, so they no longer sit next to the old files. For `full_load_append` this includes the files added to the history, so a retry does not write the same records twice. The INSERT `full_load` swap now renames the original aside before renaming the pending table into place, and renames it back if that fails, so a failed swap no longer loses the original table. If the moved-aside original cannot be dropped afterwards, the write succeeds and a warning names the table to drop by hand. Neither path is atomic, and the load strategy docs now describe what readers can see during a replace.

### Type names such as `constructor` map to String

An engine type named `constructor` or `__proto__` now falls back to `String` instead of returning an inherited object member. The Hive table manager also uses the default `s3a://` scheme for such adapter names.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### `timeout` bounds the whole query

The `timeout` option of `TrinoClient` applied to each HTTP request instead of the query. Trino answers every result-page request quickly while a query runs, so a slow query never timed out. `timeout` now bounds the whole query, from the initial request to the last result page. For `stream`, it includes the time the caller spends between rows.

A query that exceeds it throws a `TrinoTimeoutError` with the query id, and the client cancels the query on Trino. A timeout is not retried. The Trino adapter reports it as a `timeout` data-source error, as before. Queries that ran longer than `timeout` and used to succeed now fail.

### Reject control characters in Trino string values with a 400

A string value with a control character (for example a newline or tab) in a read filter or an insert write on a Trino data source no longer fails with a 500 "Unexpected error". The request is now rejected with a 400 that names the field, because Trino receives values as SQL literals. The new `rejectControlCharsInValue` helper in `@lakeql/datasource` raises this error.

Fabric binds every filter value as a parameter, so a Fabric read filter accepts such values and matches them, for example a description that contains line breaks. A query dialect declares this with the new optional `bindsStringValues` flag of `QueryDialect`; without it, the query builder rejects control characters in filter values.

### Remove `TypeMapper.toEngineType`

`TypeMapper` maps engine types to LakeQL primitive types only. `toEngineType` is removed from the interface, from `trinoTypeMapper` and from `fabricTypeMapper`, and `createTypeMapper` no longer takes a `toEngine` table. No LakeQL package called `toEngineType`, and the Trino adapter builds its DDL types from the column type tree instead. A custom adapter that implements `TypeMapper` can drop its `toEngineType` method, and a `createTypeMapper` call drops its `toEngine` argument.

### Cancel a stopped query on Trino

When a caller aborted a query with its `signal`, the client threw a `TrinoCancellationError`, but Trino kept running the query. The same happened when a `stream` loop ended early with `break`. The client now cancels the query on Trino in both cases, as it does for a `timeout`.

An abort or a timeout that hit while a large result page was downloading threw the raw abort reason instead of a `TrinoCancellationError` or `TrinoTimeoutError`, and the query kept running. Both now throw the client error and cancel the query.

### Reject names that differ only by case

The Trino write strategies and `TrinoDataSource.createTable` accepted two columns whose names differ only by case, such as `City` and `city`. Trino refuses such top-level columns at `CREATE TABLE`, and for nested fields Hive creates a table that no write can fill. The checks now reject such names before a table is created or a file is uploaded.

### Cancel impersonated Trino queries

A query that times out, is aborted, or whose stream you leave early is now cancelled on Trino when it runs as another user through `impersonateAs` (`trinoUserImpersonation`). Before, the client cancelled via `DELETE /v1/query/{queryId}`, which Trino rejects with 403 unless the service user may kill other users' queries, so the query kept running on the cluster. The client now cancels via `DELETE` on the query's current `nextUri`, which Trino allows for the client running the query. `cancelQuery` and `cancelAllQueries` use the same path for queries the client is running. For an untracked query id, `cancelQuery` still uses `DELETE /v1/query/{queryId}`.

### Report full_load errors of the INSERT strategy like append errors

With `writeConfig.strategy: "insert"`, a Trino error while `full_load` or `full_load_append` creates or fills its pending table was wrapped in a plain error. The API then answered with `INTERNAL_SERVER_ERROR` and status 500, even for a caller-side problem such as a missing schema. The error now keeps its category, so the client gets the same code as for an `append` (for example `QUERY_ERROR` or `TIMEOUT`), and the log keeps the message that names the pending table. A failed final rename is still reported as an internal error, because it may need manual recovery.

### Safer table locations, shadow names and `full_load` cleanup

`full_load` in `@lakeql/storage` now lists the `latest.<ext>/` directory with a trailing slash, so sibling keys such as `latest.parquet.bak/x` are no longer deleted as old files. In `@lakeql/adapter-trino`, the external table location is joined with exactly one slash, so a prefix like `s3a://b/` no longer produces `s3a://b//...`. Retained shadow tables get millisecond resolution plus a counter in their name, so two recreations in the same second no longer collide. The `autoCreateTable` doc now says that `full_load` always uses a pending-table swap.

### One date-time rule for Parquet writes and Trino inserts

Date-time strings are now parsed as strict ISO 8601, the same way partition paths already are. A datetime without an offset is read as UTC, so the stored value no longer depends on the server time zone. An impossible day such as `2026-02-30`, or a string that is not ISO 8601 (`"1"`, `"Mar 5"`, `"2026-01-01 00:00:00"`), is rejected with a `DataSourceValidationError` that names the column, instead of being rolled over or guessed.

A `Date` value in a `format: "date"` column is now written as `YYYY-MM-DD` in UTC instead of failing the whole write.

`@lakeql/parquet` now exports `parseISODate` and depends on `@lakeql/datasource`.

### Partitioned storage writes are readable in Trino

A storage write with `partitioning` (an `append`, or the `_all` table of a `full_load_append`) wrote its files into `<name>=<value>` directories, but created the Trino table without partition columns and registered no partitions. The mutation succeeded, yet the table returned no rows. The table now declares one partition column per segment (a bare segment keeps its field's type, a date component such as `year` is a `VARCHAR`), and the strategy registers the partitions with `system.sync_partition_metadata` after every table recreation.

A layout that a table cannot declare now fails before anything is uploaded: two segments that write the same directory name (for example `event_date:year/other_date:year`), or a date component named like a data column. Registering partitions takes longer the more partition directories a table has, because the table is recreated on every write. See the partitioning docs for numbers.

### Reject an invalid `impersonateAs` before the request

A `TrinoClient` query or stream with an `impersonateAs` value that is only whitespace or contains characters outside Latin-1 (or control characters) now fails at once with a `TrinoClientError` with status 400. Before, such a value was retried about 7 seconds and reported as a network error, or sent as an empty `X-Trino-User`. On the API this is a 400 `QUERY_ERROR`.

### Classify only fetch failures as network errors

`classifyTrinoError` returns a `NetworkError` only for the `TypeError` that `fetch` throws on a failed request. Any other `TypeError` is now reported as an unknown query error.

### Retry Fabric network errors by error code

`withRetry` in `@lakeql/fabric-client` no longer retries on error message text such as `ECONNRESET`. It retries an error whose `code`, or whose `cause`'s `code`, is `ECONNRESET`, `ECONNREFUSED` or `ETIMEDOUT`, and never a `FabricQueryError`. `FabricClientError` accepts an optional `cause` through a third `options` argument, and connection errors now carry it.

### Reject unsafe `mutation.basePath` values

The endpoint schema now rejects a `mutation.basePath` that starts with `/`, contains a `.` or `..` segment, a backslash or a control character, or has `%2e` (any case) inside a segment. Keys such as `s3://bucket/x`, `a//b` and `warehouse/data/` stay valid and are used as written. `@lakeql/datasource` exports the shared check `findBasePathIssue`. The Trino storage write strategy runs the same check on the `basePath` it receives and throws before any file is uploaded.

### Reject a nextUri on another origin

The Trino client sends your credentials to every `nextUri` it follows. It now throws a `TrinoClientError` when a `nextUri` has another origin than `host` and `port`, instead of sending the request. This breaks setups where a proxy fronts the coordinator and the coordinator returns an internal host in `nextUri`. Add that origin to the new `allowNextUriOrigins` list, in the `TrinoClient` options or in the data source `connection`. The error message names the option. A `nextUri` that is not an absolute URL also throws.

### Retry the initial statement request on 429 and 503 only

The initial `POST /v1/statement` is no longer retried on 500, 502 and 504, because the coordinator may already have accepted the statement and a retry could run an `INSERT` twice. Requests for further result pages keep retrying on 429, 500, 502, 503 and 504. A 503 from a proxy can still repeat a statement that the coordinator accepted.

### Reject the unsupported `tableProperties` option

The Trino INSERT `writeConfig` option `tableProperties` was validated but never applied to table creation. Validation now rejects it with a clear message until it is implemented. Remove the option from configs that set it.

### Reject every column name the Hive metastore cannot store

The Trino write strategies checked nested field names only for `-`. A name with another character the Hive metastore refuses, such as `:`, `,`, `<`, `(`, `;`, a quote, a tab or an emoji, passed the check and failed at `CREATE TABLE` with a raw metastore error. The check now allows letters, digits, `_`, `.`, `$` and spaces in nested names and rejects any other character. A top-level column name with `,` is rejected as well; other characters stay allowed at the top level.

Both checks run before a table is created or a file is uploaded. The error names the character and the column or field path.

### Reject out-of-range nested BIGINT values and invalid connection settings

A nested `BIGINT` value outside the 64-bit range now fails with a `DataSourceValidationError` that names the field, instead of reaching Trino. The connection config now rejects, at config time, a `host` without an `http://` or `https://` prefix, control characters or blank values in `catalog`, `schema` and `source`, and invalid `retry` values such as a negative `maxRetries`. Before, these failed at the first query.

### Read nested timestamp with time zone as DateTime

A `timestamp with time zone` inside a `ROW` or an `ARRAY` is now converted to an ISO 8601 UTC string with millisecond precision, so the `DateTime` scalar can serialize it. Before, the raw Trino text made the field fail. Fixed offsets and `UTC` convert directly. Region zones such as `Europe/Berlin` are resolved with `Intl.DateTimeFormat`. In the hour that occurs twice when clocks go back, the earlier instant is used, so a value from the second pass of that hour can be one hour off. A zone the runtime does not know gives `null` and one warning per zone and process, naming the zone and the column path.

## @lakeql/adapter-trino@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/adapter-trino@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
