## @lakeql/adapter-clickhouse@3.0.0-canary.1 (canary)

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

### ClickHouse read adapter

The new `@lakeql/adapter-clickhouse` package reads from ClickHouse over HTTP. It supports basic authentication and TLS server verification with `tls.caCert`. Connection users with `readonly=1` are not supported, because the adapter sets query settings on every request.

### Scaffold ClickHouse projects

`create-app` can now scaffold a project that uses ClickHouse. It writes the adapter registration, the connection config and the `CLICKHOUSE_*` environment variables.

### Custom LIKE escape clause

`QueryDialect` has a new optional field, `likeEscapeClause`. It sets the SQL fragment that follows a `LIKE` pattern. Leave it unset to keep the default `escape '\'`, or set it to an empty string for databases whose `LIKE` already escapes with a backslash.

### Cancel reads with an abort signal

`DataSourceReadInput` accepts an optional `signal`, and `createSqlReadStrategy` forwards it to `dataSource.query`. Adapters that support cancellation can now stop a running read.

### Reusable conformance suite

The data source conformance suite is available at `@lakeql/datasource/testing/conformance`. It takes the catalog, schema, table and column type to test against. `vitest` is an optional peer dependency of `@lakeql/datasource`, needed only by this entry point.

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

### Exact decimals on the read path

ClickHouse sets `output_format_json_quote_decimals`, so decimals arrive as exact strings. Fabric selects each `Decimal` column as text under the alias `__lakeql_d_<column>` through the new optional `QueryDialect.decimalToText`, and the response normalizer (`textAliasPrefix`) renames it back; a sort field keeps its raw column for `ORDER BY`. Trino needs no change. The response transformer checks decimal text and fills it up to the scale, rejects a number or `bigint` in a `Decimal` field, turns decimal text in a `Float` field into a number and rejects decimal text with a fraction in an `Integer` field. A ClickHouse map in the `object` form (the adapter default) that holds `Decimal` values delivers text instead of numbers without a `pull`; the text is not padded to the scale (`"1.5"`, not `"1.50"`). Use the `entries` form for typed, padded values. The Fabric path is not verified against a real Fabric yet.

### ClickHouse write support

`@lakeql/adapter-clickhouse` now writes with the `append`, `full_load` and `full_load_append` load strategies. Rows travel as `JSONEachRow` in the request body, never as SQL text. Every value is checked against the column type before the first statement: integer ranges, 64-bit integers only as safe numbers, bigints or decimal strings, dates only as ISO strings or `Date` objects, tuples with exactly their fields, and `null` only for `Nullable` columns. A map column accepts an object or a list of `{ key, value }` entries.

### Atomic full loads

`full_load` loads a pending table and swaps it in with `EXCHANGE TABLES`, so readers never see a half-loaded table and a failed load leaves the target unchanged. A change of the table's columns fails the load with the column names. The swap needs an `Atomic` or `Replicated` database and `CREATE`, `DROP`, `INSERT`, `SELECT`, `ALTER` and `TRUNCATE` on the database. `keepShadowTables` keeps the previous data in a `__previous_` table.

### Write options

`writeConfig` accepts `orderBy`, `batchSize`, `autoCreateTable` and `asyncInsert`. Tables the adapter creates use `ORDER BY tuple()` unless `orderBy` is set, which is slow on large tables, and have no `PARTITION BY`. Inserts use `async_insert=1` and `wait_for_async_insert=1` by default and take about 60 ms each. A flush error, such as a failing `CHECK` constraint, fails every insert collected in that flush, so set `asyncInsert` to `false` for tables with constraints or materialized views. A write of more rows than `batchSize` is not atomic across batches. `full_load_append` replaces `<table>_latest` and appends to `<table>_all`, like the Trino adapter.
