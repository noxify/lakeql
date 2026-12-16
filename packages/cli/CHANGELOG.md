## @lakeql/cli@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

### BigInt and UnsignedInteger field types

`PrimitiveType` has two new values, `BigInt` and `UnsignedInteger`. After `lakeql pull`, Trino and Fabric `bigint` and ClickHouse `Int64`, `Int128`, `Int256`, `UInt64`, `UInt128` and `UInt256` are `BigInt` fields, and ClickHouse `UInt32` is an `UnsignedInteger` field. Integer types that fit 32 bits stay `Integer`. The GraphQL scalar of an affected field changes from `Int` to `BigInt` or `UnsignedInt`, and its filter type changes from `IntFieldComparison` to `BigIntFieldComparison` or `UnsignedIntFieldComparison`. Update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need two new cases. Endpoint files keep `Integer` until you run `lakeql pull` again. This replaces the `Integer` mapping of ClickHouse `Int64` to `Int256`.

### No min and max on BigInt fields

The endpoint validator rejects `min` and `max` on a `BigInt` field with a clear message, because the bounds are numbers and cannot hold values beyond 2^53. Remove them from a field that is now `BigInt`. An `UnsignedInteger` field accepts `min` and `max`, but not a negative or fractional bound. The Studio offers `BigInt` and `UnsignedInteger` as field types and no validations for `BigInt`. The total record count and the page counters stay numbers.

### UnsignedInt scalar

`UnsignedInteger` fields use the new `UnsignedInt` scalar: a JSON number from 0 to 2^53-1 with strict parsing. Negative numbers, fractions, strings such as `"42"` and `"12abc"` and values above 2^53-1 are rejected. A code generator must map `UnsignedInt` to `number`. Generated mutation inputs use the scalar for `UnsignedInteger` and `BigInt` fields.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Decimal scalar with string output

`@lakeql/api` registers a `Decimal` scalar. A `Decimal` field is always a string with the scale of its column in the response (`"12.50"`), so a client never sees a rounded number. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits. The resolver receives a `DecimalValue`, a new export of `@lakeql/datasource`. A longer number, a number with an exponent and any text that is not a plain decimal are rejected. Clients must read the value with `Number(value)` or a decimal library, and a code generator must map `Decimal` to `string`. Mutation fields take `Decimal` instead of `Float`. Filters use `DecimalFieldComparison`. Each adapter binds a filter value as text with a cast, never as a number: Trino renders `DECIMAL '<text>'`, Fabric casts the text to `decimal(P,S)`, ClickHouse binds `Decimal(P, S)`. A custom adapter that binds query values must handle `DecimalValue` (use `DecimalValue.is`).

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

### Maps, arrays and writes with 64-bit integers

Map values and array items of type `BigInt` are exact strings, and a `BigInt` map key stays a string instead of being rounded by `Number()`. In the `object` map form, every `bigint` value is a string, so `JSON.stringify` does not fail. An `UnsignedInteger` map key is read back as a number and fails when it is above 2^53-1. The Parquet writer rejects an integer outside -2^63 to 2^63-1 with an error that names the column. Mutation inputs of `BigInt` fields take the `BigInt` scalar instead of `Int`.

## @lakeql/cli@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/cli@2.0.0

### Generated validations.ts for Mutations, Including Nested Fields

Endpoints that combine field-level validations with an enabled mutation generate a `validations.ts` that exports `validationSchema`, next to `mutation-schema.ts`, so the generated `import { validationSchema } from "./validations"` resolves. Validations on fields nested inside an `Object` or an `Array`-of-`Object` are emitted into the generated schema instead of being dropped.

### The API Checks Endpoint Data Sources at Startup

Before the server accepts requests, it checks the generated `config.ts` of every endpoint. The endpoint's data source must be configured in `lakeql.config.ts` and use the adapter the endpoint was generated for. Otherwise startup fails with an `EndpointSourceError` that lists every mismatching endpoint. Before, such an endpoint started fine and failed on every query.

### `pull` Records the Data Source in `endpoint.ts`

A pulled `endpoint.ts` now contains the `dataSource` it was pulled from. Recreating the endpoint with `create-endpoint --from-file` keeps the right data source without editing the file.

### `init` Writes `lakeql.config.ts` or `lakeql.config.mjs`

`init` offers `lakeql.config.ts` (recommended) and `lakeql.config.mjs`. It no longer offers `lakeql.config.json`, which the config loader never accepted. `init` detects an existing config with any supported extension and warns about a leftover `lakeql.config.json`. When you confirm the overwrite, a config with another extension is removed, so only one config remains. `@lakeql/config` exports `SUPPORTED_CONFIG_EXTENSIONS`, the extensions the loader accepts.

### Endpoint Write Method: Storage or Insert

An endpoint's `mutation` block takes an optional `writeMethod`, either `"storage"` or `"insert"`. An absent value means `"storage"`. With `"storage"`, `basePath` is required, and partitioning and auto-fill apply. With `"insert"`, the schema rejects `basePath`, a partition string and auto-fill fields, because the Trino `INSERT INTO` strategy uses none of them. Validation errors inside `mutation` report their exact path, for example `mutation.writeMethod`, instead of a generic `Invalid input` at `mutation`. `@lakeql/schema-generator` exports `flattenEndpointIssues` and `effectiveWriteMethod` for this.

Generated code carries the method into the write config (`DataSourceWriteConfig.writeMethod`). The Trino storage and insert strategies throw before any write when the endpoint's method does not match the data source's `writeConfig.strategy`. The insert strategy also rejects a `basePath`, a partition string or `autoFillFields` in its write config instead of ignoring them. `create-endpoint` shows the method in its summary and generates a resolver that references only the `storageConfig` keys it emits, which fixes a type error for `full_load` endpoints with a partition string.

### Auto-Fill Fields and Endpoint Schema Version 2.0

Endpoint definitions declare a write timestamp on a field with `options.autoFill: "write_timestamp"`. The field must be a top-level `DateTime` field under an enabled `append` or `full_load_append` mutation with the storage write method. Every write populates it server-side, together with its derived `<column>_year` and `<column>_month` companion columns. The query type and the table expose all three; the mutation input leaves them out. The schema rejects auto-fill on any other field type, on nested fields, with `full_load`, and without an enabled mutation. It rejects partition segments that reference a companion column; use the component form of the primary field (`load_timestamp:year`) instead.

The endpoint schema version is `"2.0"` (`ENDPOINT_SCHEMA_VERSION`, with an `isSupportedVersion` helper). `"1.0"` definitions and `partitioning: true` are rejected, and there is no compatibility shim. The shared helpers `deriveAutoFillColumns`, `autoFillCompanionNames`, `findReservedNameCollisions` and `AUTO_FILL_WRITE_TIMESTAMP` are exported from `@lakeql/schema-generator/endpoint-schema`.

`DataSourceWriteConfig` in `@lakeql/datasource` has an optional `autoFillFields` entry, so adapters forward auto-fill directives to the write pipeline. The write pipeline no longer partitions by an implicit write timestamp. Every `append` and `full_load_append` with `autoFillFields` stamps each named field and its companions from one shared write clock, whether partitioning is on or off; only the partition path depends on `partitioning`. An `append` that partitions over an auto-fill field succeeds although the records do not carry that field, because the field is populated before the records are grouped. `enrichJsonSchemaWithAutoFill` and `injectAutoFillValues` replace `enrichJsonSchemaWithTimestamp` and `injectLoadTimestamp`.

### Partition Segments: Bare Names and Date Components

A bare partition name such as `region` partitions by the raw field value (`region=EU`), for every field type. The mode that turned a bare name into a `year=/month=/day=` path is removed, together with `partitioningFormat`.

`Date` and `DateTime` fields are valid partition segments only with a component, for example `event:year/event:month/event:day`. A `Date` field accepts `year`, `month` and `day` (`datePartitioningComponents`); `hour`, `minute` and `second` need a `DateTime` field. A bare date segment, a component on a non-date field, or a time component on a `Date` field is rejected with a message that names the fix. A definition that still sets `mutation.partitioningFormat` fails validation with a migration hint.

`@lakeql/schema-generator` drops `partitioningFormats`, `PartitioningFormat` and `MutationConfig.partitioningFormat`, and renames `validatePartitioningFormat` to `validatePartitioningString`. `@lakeql/storage` drops `generatePartitionPath`, `groupRecordsByPartition`, `WritePipelineConfig.partitioningFormat` and the `"field"` partition mode. `PartitionMode` is `"disabled" | "custom"`. `@lakeql/datasource`, `@lakeql/file-generator`, the CLI and the Trino write strategy no longer carry `partitioningFormat`.

### Code-First Endpoints with defineEndpoint

The `@lakeql/endpoint` package lets you write an endpoint definition in TypeScript or JavaScript. `defineEndpoint` takes `fields` as a record keyed by field name and `mutation.partitioning` as an array of segments, and returns the same definition the JSON format describes. It only converts and never throws. `create-endpoint` and `export` validate the loaded value, and for code files their issue paths use your field keys (falling back to the list position when a name is missing, invalid or duplicated). In TypeScript, partition segments are checked against your fields. `@lakeql/endpoint/print` prints a definition back as a `defineEndpoint` source file. Projects scaffolded with create-app include `@lakeql/endpoint`. The package had no earlier npm version, so its first published version is 2.0.0.

`create-endpoint --from-file` accepts `.ts`, `.mjs` and `.js` files next to `.json`, with identical generated output. The `export` command validates a definition file and writes it as JSON, for example to import it into the Endpoint Builder.

### create-endpoint --adapter

`create-endpoint` has an `--adapter <name>` option and prints the adapter it wrote to the generated config. It is only needed with `--source-path`, see "`create-endpoint` Checks the Data Source and Takes Its Adapter".

### One Shared Validator

`@lakeql/schema-generator` exports `validateEndpointDefinition`. The CLI (`create-endpoint`, `export` and `pull`) and the Endpoint Builder share it, so the same definition gives the same issues everywhere. For a definition that fails exactly one check, the CLI keeps its error code and output.

### Errors Reported at Generation Time

These definitions were accepted by `create-endpoint` and failed later. They are rejected at generation time now, in the CLI and in the Endpoint Builder export, with a message that says what to change:

- A partition segment that names no field. Every write used to fail with `PartitionFieldError`.
- A partition segment that names an `Object` or `Array` field. Writes did not fail, but every record landed in one partition named `[object Object]`.
- A `regex` validation pattern that does not compile. The generated `validations.ts` threw when it loaded, so the API did not start.

`"partitioning": ""` reports one message ("Partitioning needs at least one segment, or set it to false.") instead of two raw schema messages. The error code stays `ENDPOINT_VALIDATION_FAILED`.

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

### API Names of Custom Fields Are Used As Written

For custom endpoints, the GraphQL name is exactly the field's `name`. `sanitizeFieldName` is used only by `pull`. A custom field such as `_id`, `value_` or `order__line` used to be exposed as `id`, `value` and `order_line`, and reading it was broken. It is exposed under its own name now, so queries that use the old names have to change.

### pull Validates and Skips Invalid Tables

`pull` names every field with the same rule as before, so the API names of pulled tables do not change. It records the real column in `column` when it differs. A table whose columns collide after sanitizing, or whose definition is invalid (for example a column longer than 128 characters), is skipped with a message that points to `create-endpoint` with an explicit `column`. The other tables are generated, and the command ends with the error `BULK_PULL_PARTIAL_FAILURE`, which lists the skipped tables. The `--allow-skipped` option prints the skipped tables as a warning instead. It covers validation failures only, never connection or write errors.

### Generated Folders Contain Only endpoint.ts

`pull` and `create-endpoint` write `endpoint.ts`, which starts with `// Generated by lakeql-cli. Do not edit.`. They write no `endpoint.json` and no `json-schema.json`. The generated code imports `./endpoint` and derives the JSON Schema and the field map when it loads, so it imports `@lakeql/endpoint` at runtime. Projects scaffolded with create-app include that package.

`create-endpoint` asks before it replaces a folder. When the input file sits inside that folder, the prompt names it. `--from-file` only reads its input, and it validates the input before anything is deleted, so an invalid file leaves the folder untouched. Keep hand-maintained definitions outside generated folders. To bring a definition into the Endpoint Builder, use `lakeql-cli export`, because generated folders hold no JSON.

### Optional Fields Inside Object and Array Items

Fields inside an `Object` field or an `Array` item were always required in the generated mutation input, so GraphQL rejected a partial nested object. They follow `options.required` at their own level now, like top-level fields: optional unless `required: true` is set. `readOnly` also applies per level, so a nested field is no longer left out of the input because a top-level field with the same name is read-only.

### Optional Validated Fields May Be Omitted

In the generated `validations.ts`, an optional field with validations used `.nullable()`, which rejected a request that left the field out. It uses `.nullish()` now, so the field may be `null` or omitted. A value that is present is still validated.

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

### Nested GraphQL Types Are Named by Path

Nested `Object` and `Array` item types below the first level are named after their full path, for example `Sales_Orders_Shipping_Address` for `shipping.address`. Before, every nested type was named after the root (`Sales_Orders_Address`). Two nested fields with the same name at different levels (`address` and `shipping.address`) therefore shared one type, and one of them lost its fields in the query type, the mutation input and the interface.

Types on the first level keep their names. Clients that reference a deeper type by name, for example in a fragment, have to use the new name. Two fields that would still map onto one type name, such as `address` and `Address` on the same level, fail generation with a message instead of overwriting each other.

### Enforce documented read and write authorization in generated endpoints

Generated query fields now require both a signed-in user and a passing read rule, so a rule that denies access is no longer bypassed by logging in. Generated mutation fields now require a signed-in user and a matching Mutation rule, and are denied without one. Errors thrown by the write strategy are mapped to GraphQL errors the same way as query errors. Regenerate your endpoints to pick this up.

### `create-endpoint` Checks the Data Source and Takes Its Adapter

Without `--source-path`, `create-endpoint` reads `lakeql.config.ts` anyway, and now uses it. The data source of the definition must be configured, otherwise the command fails with `ENDPOINT_UNKNOWN_DATA_SOURCE` and lists the configured sources. The adapter is taken from that data source, so a Fabric endpoint no longer needs `--adapter fabric`. A given `--adapter` must match the data source, otherwise the command fails with `ENDPOINT_ADAPTER_MISMATCH`. With `--source-path` nothing is checked, the adapter is `--adapter` or `trino`, and the summary prints the adapter line as a warning.

### The Default Data Source Fallback Is Visible

A definition without `dataSource` targets the data source named `default`. `create-endpoint` prints that summary line as a warning, `dataSource: default (not set in the definition; ...)`, instead of a plain info line. The Endpoint Builder shows a hint under an empty Data source input that says the same. The hint does not block export.

### Export generated object refs

Each generated `query-schema.ts` now exports the object reference of its types, so you can extend a pulled type with `builder.objectField`. The `create-registry` help text no longer claims that the registry makes `createPermission` type-safe.

### Field names from non-Latin and accented columns

`sanitizeFieldName` normalizes names to NFC, transliterates them with the `transliteration` package and cuts the result to 128 characters. German umlauts and `ß` keep their current result (`ä` becomes `ae`). Other Latin diacritics are dropped (`café` becomes `cafe`), other scripts are romanized (`Привет` becomes `Privet`), and a character without a mapping becomes `_`. Colliding names still end in `PullNamingError`. Definitions that were pulled earlier keep their stored names.

### `@lakeql/helpers/special-characters` removed

The `special-characters` export of `@lakeql/helpers` is removed. Use `sanitizeFieldName` from `@lakeql/schema-generator/field-name`.

### Negative min and max validation bounds generate valid code

A `min` or `max` validation with a negative value no longer crashes code generation. The generated Zod chain now contains the negative literal, for example `z.number().min(-5)`.

### Repeated partition keys are rejected

A `mutation.partitioning` value that writes the same Hive key twice, such as `a:year/b:year`, `a:year/a:year`, `year/a:year` or `region/region`, now fails validation with a message naming the repeated key.

### Names Are Looked Up as Own Keys

A name such as `constructor`, `toString` or `__proto__` is no longer found as an inherited member. `lakeql-cli add constructor` now reports an unknown feature, and `create-endpoint` reports an unconfigured data source. `create-lakeql-app --ds-names` accepts these names, and the scaffold keeps a `__proto__` key as an own key in the plan, in dependencies and in the generated config.

### API Lookups Use Own Keys

An unknown data-source error category falls back to the generic "Unexpected error" response, and a data source without its own entry uses the global impersonation resolver.

### Column types are parsed by bracket depth

`parseColumns` no longer uses `json-column-parser`. Multi-word and multi-parameter types such as `timestamp(3) with time zone` and `decimal(10, 2)` are kept whole, also inside `array(...)` and `row(...)`. Row field names may be quoted, non-ASCII or start with a digit. A type the parser cannot read keeps its source text and is listed by the new `parseColumnsWithIssues`.

`pull` and `bulk-pull` print a warning naming the table and column for a type that cannot be read, and generate that field as String.

A re-pull of a table with `timestamp with time zone` columns changes those fields from String to DateTime in the generated definition. Columns with `decimal(p, s)` or `timestamp with time zone` inside an array or row, and rows with such fields or with quoted or non-ASCII field names, are now generated as Array or Object with the right item types instead of String or a broken array.

### `pull` renames top-level columns named `and` or `or`

An endpoint definition no longer accepts a top-level field named `and` or `or`, so a table with such a column made `pull` write a definition that failed validation and skipped the table. `pull` now names the field with a trailing underscore (`or` becomes `or_`, `AND` becomes `AND_`) and keeps the real column in `column`, so reads and writes still address the data source by the column. Nested struct fields keep the names. If the renamed name collides with another column, for example `or` and `or_`, `pull` reports the collision as it does for other sanitized names.

### Valid GraphQL Names for Unusual Schema and Table Names

`pull` and `create-endpoint` now sanitize schema and table names the same way as field names, so a table such as `_1` or `日本` no longer produces an invalid GraphQL name or generated TypeScript that does not parse. Names that were already valid do not change. When two tables of one `pull` run derive the same names (for example `a_b` and `aB`), the second one is skipped and listed in the skipped-tables report with a `PullNamingError` message.

### Stricter `--concurrency`, duplicate tables and abort detection

`--concurrency` now accepts only a positive decimal integer. Values such as `1.9`, `0x10`, `1e3` and `5` are rejected instead of being rounded or converted.

A table listed twice in a bulk config (same data source, catalog and schema) and a repeated `--table` value are rejected with a clear error instead of being pulled twice into the same directory.

`config-registry.ts` is sorted by byte-wise posix path, so the generated registry no longer depends on the operating system.

A failure is only treated as a user abort when it is the prompt library's own abort error. Before, any error text that contained "canceled", "cancelled", "aborted" or "interrupted" (for example a table named `canceled_orders` or a fetch timeout) printed "Aborted by user." and exited with code 0. Such failures now exit with a non-zero code.

### Keep lone quotes in highlighted code and fail clearly on unserializable values

Highlighted code lines no longer drop a lone quote character, so `x = "abc` prints with its quote. `serializeDeterministic` now throws a `TypeError` for values without a JSON representation, and `wrapText` accepts a negative prefix width.

## @lakeql/cli@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/cli@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/cli@0.7.7

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/cli

## 0.7.6

### Patch Changes

- Updated dependencies [e0329fb]
  - @lakeql/file-generator@0.1.12

## 0.7.5

### Patch Changes

- eff63b4: update dependencies
- eff63b4: improve error handling for bulk pull: collect and display individual item failures

  When running `pnpm cli pull --bulk` with more than 10 items per entry, individual item failures were not properly collected and displayed. The user would see only a generic error message without knowing which specific tables or views failed.

  This issue only occurred in compact mode (>10 items per bulk entry), as the parallel worker pattern wasn't aggregating individual failures. Normal pulls and smaller bulk operations were not affected.

  This improvement now:

  - Collects all failed items during parallel execution
  - Displays a detailed error report showing:
    - The count of failed items
    - The full path of each failed item (catalog.schema.item_name)
    - The specific error message for each failure

  This makes it much easier to identify and troubleshoot which tables or views encountered issues during bulk imports.

- Updated dependencies [eff63b4]
  - @lakeql/response-transformer@0.1.6
  - @lakeql/helpers@0.1.6
  - @lakeql/file-generator@0.1.11
  - @lakeql/schema-generator@0.4.5

## 0.7.4

### Patch Changes

- bfcca1a: update dependencies
- Updated dependencies [bfcca1a]
  - @lakeql/column-parser@0.1.5
  - @lakeql/file-generator@0.1.10
  - @lakeql/helpers@0.1.5
  - @lakeql/logger@0.2.2
  - @lakeql/response-transformer@0.1.5
  - @lakeql/schema-generator@0.4.4
  - @lakeql/trino-client@0.4.1

## 0.7.3

### Patch Changes

- f5fb9de: Show compact live per-item progress for bulk pull entries with more than 10 tables or views, cap total bulk pull concurrency at 8 operations by default, and add a `--concurrency` option so both bulk and non-bulk multi-item pulls can tune that limit.

## 0.7.2

### Patch Changes

- 10d231c: Export `loadBulkConfig` function for testing and add comprehensive test suite for bulk config loading. Supports multiple config file formats (.mjs, .json, .js, .ts) with auto-discovery and explicit paths.

## 0.7.1

### Patch Changes

- ed10860: Improve pull command UX for large table selections by switching to compact live output.

  - for interactive pull with >10 tables selected: use compact live progress (`Completed X/Y | Active A/B`) instead of rendering one task line per table
  - parallelizes table pulls with bounded concurrency (8 concurrent workers) to balance speed and resource usage
  - displays active table names (up to 5) with `… +N more active` indicator when queue is large
  - prevents terminal flooding for large schema pulls while maintaining visibility into active work

## 0.7.0

### Minor Changes

- c7a14f5: Add `generate-import-config` command to generate an `import.config.mjs` from already-pulled schemas.

  - scans `schemas/generated/<catalog>/<schema>/<table>/` and builds a ready-to-use bulk pull config
  - previews the generated config in the terminal before writing
  - prompts for confirmation before writing; warns and asks for overwrite confirmation when file already exists
  - `--force` flag skips confirmation and overwrites without prompting
  - `--output <path>` to customise the output file (default: `import.config.mjs` in the invocation directory)

## 0.6.2

### Patch Changes

- dec54a0: Improve CLI pull UX and harden code generation/error handling.

  - fix CLI argument parsing so `pull` executes instead of showing help
  - improve CLI error rendering with clearer contextual messages
  - remove implicit dotenv loading from CLI runtime (environment must be provided by caller)
  - add interactive pull task progress and generate config registry once per run
  - expand logger console helpers with `info` and `warning`
  - harden schema generation for invalid field names by central normalization in schema-generator
  - add/adjust regression tests for pull output and identifier handling

- Updated dependencies [dec54a0]
  - @lakeql/logger@0.2.1
  - @lakeql/schema-generator@0.4.3
  - @lakeql/file-generator@0.1.9

## 0.6.1

### Patch Changes

- bf033ab: Improve `pull` command UX by adding explicit progress and completion messages for successful runs.

  - Print a visible start message before generation begins.
  - Print a clear success summary after files are generated, including item count and target path.
  - Update CLI pull documentation examples to reflect the new output.
  - Add test coverage for the new pull command output messaging.

## 0.6.0

### Minor Changes

- ef6209b: Improve CLI reliability, command execution, and user-facing diagnostics.

  - Fix command argument parsing so direct subcommands (for example `pull`) execute correctly instead of falling back to help output.
  - Add structured top-level CLI error handling with headline, reason, error code, root cause and actionable hints.
  - Handle user aborts consistently as non-error exits (`exitCode: 0`) and render them as warnings.
  - Introduce typed CLI errors (`CliError`) to keep command failures consistent across commands.
  - Add Trino request context to failures in `pull`, `list-schemas`, `list-tables`, `list-views` and `list-columns`.
  - Validate bulk pull config entries strictly (each entry must define `schema` and at least one non-empty `tables` or `views` list).
  - Remove implicit `.env` loading from the CLI runtime so environment injection is explicit and standalone-friendly.

### Patch Changes

- Updated dependencies [ef6209b]
  - @lakeql/logger@0.2.0

## 0.5.1

### Patch Changes

- 2acd5ad: Fix config loading when using `lakeql.config.json` on Node.js 24 with ESM.

  When `c12` fails with `ERR_IMPORT_ATTRIBUTE_MISSING` for JSON config imports, `@lakeql/cli` now falls back to reading `lakeql.config.json` directly and still applies default config values.

  The CLI also exits successfully when invoked without arguments, printing the top-level help instead of treating the missing command as an error.

  Other config loading errors are still rethrown unchanged.

## 0.5.0

### Minor Changes

- b48beff: Extract command metadata into standalone modules for documentation builds

  - Separated command structure (options, arguments, descriptions) from action handlers into dedicated `metadata/` files
  - Added `commands-metadata.ts` module with `getCommandConfig` and `availableCommands` exports for programmatic introspection
  - Exported `CommandConfig`, `CommandOptionMeta`, and `CommandArgumentMeta` types from package entry
  - Updated `tsdown.config.ts` to produce a separate `commands-metadata` entry point
  - Removed standalone `format-field-tree.ts` file (inlined into `create-endpoint.ts`)

### Patch Changes

- Updated dependencies [b48beff]
- Updated dependencies [de184c3]
  - @lakeql/column-parser@0.1.4
  - @lakeql/file-generator@0.1.8
  - @lakeql/helpers@0.1.4
  - @lakeql/logger@0.1.3
  - @lakeql/response-transformer@0.1.4
  - @lakeql/schema-generator@0.4.2
  - @lakeql/trino-client@0.4.0

## 0.4.2

### Patch Changes

- Updated dependencies [3ba4ef2]
  - @lakeql/schema-generator@0.4.1
  - @lakeql/file-generator@0.1.7

## 0.4.1

### Patch Changes

- 3d4e6c9: Add configurable partitioning support for write pipelines
  - Introduce `partitioning` and `partitioningFormat` options to mutation config
  - Support timestamp-based (default), field-based, custom format, and disabled partitioning modes
  - Add validation for custom partition format strings with date component extraction
  - Enrich schema and records with `load_timestamp` for timestamp-based partitioning
  - Generate flat paths when partitioning is disabled
  - Group records by partition field or custom format segments
  - Wire partitioning config through CLI generation and file-generator output

- 5c3c967: update dependencies
- Updated dependencies [3d4e6c9]
- Updated dependencies [5c3c967]
  - @lakeql/schema-generator@0.4.0
  - @lakeql/file-generator@0.1.6
  - @lakeql/response-transformer@0.1.3
  - @lakeql/column-parser@0.1.3
  - @lakeql/trino-client@0.3.1
  - @lakeql/helpers@0.1.3

## 0.4.0

### Minor Changes

- 5227bfa: Add bulk pull mode (`--bulk`) to the `pull` command for importing multiple schemas and tables from a single config file.
  - New `--bulk` flag enables bulk mode
  - New `--bulk-config <path>` option to specify config file (default: `import.config.mjs`)
  - Config file is an ES module exporting an array of `{ schema, tables?, views?, catalog? }` entries
  - Schema entries are processed in parallel using `listr2`
  - Catalog precedence: CLI flag > config entry > ENV variable
  - Config registry is generated once at the end (not per entry)
  - Exports `BulkPullConfig`, `BulkPullEntry`, and `LakeQLConfig` types for type-safe config files
  - Replaces `ora` with `listr2` for structured terminal output
  - Extracts reusable `executePull` action from the pull command
  - Migrates config loading to [c12](https://github.com/unjs/c12) — supports `.mjs`, `.ts`, `.js`, `.json` formats
  - `lakeql.config.mjs` now takes precedence over `lakeql.config.json`
  - `init` command now lets you choose between `.mjs` (recommended) and `.json` format

## 0.3.0

### Minor Changes

- abadd24: Add configurable storage adapter type (`s3` | `minio`) to the mutation pipeline. Credentials are read from standard environment variables per adapter (AWS*\* for S3, MINIO*\* for MinIO). The `bucket` field is now part of the per-endpoint mutation configuration alongside `basePath`. Generated `config.ts` exports a typed `storageConfig` object.

### Patch Changes

- abadd24: Fix env validation still triggering for non-Trino commands after bundling. Replace eager `createEnv()` with lazy `getEnv()` that only validates when called. Use Commander's `.env()` for catalog option fallback. Remove unused `--no-interactive` flag from `create-endpoint`. Add `--force` flag to skip overwrite confirmation.
- abadd24: Stop generating `mutation-schema.ts` when no `mutation` config is present in the endpoint definition. Previously, omitting the `mutation` field would still produce a placeholder resolver.
- Updated dependencies [abadd24]
  - @lakeql/schema-generator@0.3.0
  - @lakeql/file-generator@0.1.5

## 0.2.4

### Patch Changes

- Updated dependencies [136670e]
  - @lakeql/file-generator@0.1.4
  - @lakeql/schema-generator@0.2.1

## 0.2.3

### Patch Changes

- e1650f8: Stop generating `mutation-schema.ts` when no `mutation` config is present in the endpoint definition. Previously, omitting the `mutation` field would still produce a placeholder resolver — now it correctly skips the file.

## 0.2.2

### Patch Changes

- 5031bcb: Defer env validation to commands that actually need Trino access. Commands like `create-endpoint`, `config-registry`, and `init` no longer require a valid `.env` file to run. Use Commander's `.env()` for catalog option fallback. Remove unused `--no-interactive` flag from `create-endpoint`.

## 0.2.1

### Patch Changes

- 878220b: Defer env validation to commands that actually need Trino access. Commands like `create-endpoint`, `config-registry`, and `init` no longer require a valid `.env` file to run.

## 0.2.0

### Minor Changes

- c30f3d9: Add mutation pipeline support across the LakeQL stack.
  - **schema-generator**: Extend endpoint definition schema with optional `mutation` config (load strategy + base path) and per-field `options` (required, validations)
  - **cli**: Generate working mutation resolvers that invoke the write pipeline, generate Zod validation schemas from field options, display mutation config in `create-endpoint` summary, set `mutation: false` for pulled endpoints
  - **api/trino-client/create-app**: Dependency updates to support the new write pipeline integration

### Patch Changes

- Updated dependencies [c30f3d9]
  - @lakeql/schema-generator@0.2.0
  - @lakeql/trino-client@0.3.0
  - @lakeql/file-generator@0.1.3

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- Updated dependencies [450ba80]
- Updated dependencies [9c7ff16]
- Updated dependencies [2432512]
  - @lakeql/response-transformer@0.1.2
  - @lakeql/schema-generator@0.1.2
  - @lakeql/file-generator@0.1.2
  - @lakeql/column-parser@0.1.2
  - @lakeql/trino-client@0.2.0
  - @lakeql/helpers@0.1.2
  - @lakeql/logger@0.1.2

## 0.1.1

### Patch Changes

- 974e04d: Add package README files
- Updated dependencies [974e04d]
  - @lakeql/column-parser@0.1.1
  - @lakeql/file-generator@0.1.1
  - @lakeql/helpers@0.1.1
  - @lakeql/logger@0.1.1
  - @lakeql/response-transformer@0.1.1
  - @lakeql/schema-generator@0.1.1
  - @lakeql/trino-client@0.1.1

## 0.1.0

### Minor Changes

- 12dd6ae: initial release

### Patch Changes

- Updated dependencies [12dd6ae]
  - @lakeql/column-parser@0.1.0
  - @lakeql/file-generator@0.1.0
  - @lakeql/helpers@0.1.0
  - @lakeql/logger@0.1.0
  - @lakeql/response-transformer@0.1.0
  - @lakeql/schema-generator@0.1.0
  - @lakeql/trino-client@0.1.0
