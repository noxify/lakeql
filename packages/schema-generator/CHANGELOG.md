## @lakeql/schema-generator@3.0.0-canary.1 (canary)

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

### No min and max on BigInt fields

The endpoint validator rejects `min` and `max` on a `BigInt` field with a clear message, because the bounds are numbers and cannot hold values beyond 2^53. Remove them from a field that is now `BigInt`. An `UnsignedInteger` field accepts `min` and `max`, but not a negative or fractional bound. The Studio offers `BigInt` and `UnsignedInteger` as field types and no validations for `BigInt`. The total record count and the page counters stay numbers.

### No min or max on Decimal fields

The validator rejects `min` and `max` on a `Decimal` field with a clear message, because the bounds are numbers and cannot hold exact decimals. Studio does not offer them. After `lakeql pull`, a field that had `min` or `max` on a `Float` column has no bounds as a `Decimal`, and the validator reports a leftover bound. Remove it.

### UnsignedInt scalar

`UnsignedInteger` fields use the new `UnsignedInt` scalar: a JSON number from 0 to 2^53-1 with strict parsing. Negative numbers, fractions, strings such as `"42"` and `"12abc"` and values above 2^53-1 are rejected. A code generator must map `UnsignedInt` to `number`. Generated mutation inputs use the scalar for `UnsignedInteger` and `BigInt` fields.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

## @lakeql/schema-generator@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/schema-generator@2.0.0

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

### An endpoint definition rejects top-level fields named `and` or `or`

The generated filter input of an endpoint adds the group keys `and` and `or` next to the filterable fields, so a top-level field with one of these names produced a generated file with a duplicate property that did not type-check, and a field named `And` or `OR` failed at query time because the query builder reads such a key as a group. The endpoint definition schema now rejects a top-level field named `and` or `or`, in any case, with `fields.<i>.name: A top-level field name must not be one of "and", "or" (compared case-insensitively): ...`. Nested fields may keep the names, and a column with that name can be exposed through a different `name` and `column`. The `@lakeql/cli` and Studio print the issue through the existing schema issue path.

### Field names from non-Latin and accented columns

`sanitizeFieldName` normalizes names to NFC, transliterates them with the `transliteration` package and cuts the result to 128 characters. German umlauts and `ß` keep their current result (`ä` becomes `ae`). Other Latin diacritics are dropped (`café` becomes `cafe`), other scripts are romanized (`Привет` becomes `Privet`), and a character without a mapping becomes `_`. Colliding names still end in `PullNamingError`. Definitions that were pulled earlier keep their stored names.

### `@lakeql/helpers/special-characters` removed

The `special-characters` export of `@lakeql/helpers` is removed. Use `sanitizeFieldName` from `@lakeql/schema-generator/field-name`.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Negative min and max validation bounds generate valid code

A `min` or `max` validation with a negative value no longer crashes code generation. The generated Zod chain now contains the negative literal, for example `z.number().min(-5)`.

### Repeated partition keys are rejected

A `mutation.partitioning` value that writes the same Hive key twice, such as `a:year/b:year`, `a:year/a:year`, `year/a:year` or `region/region`, now fails validation with a message naming the repeated key.

### Reject definitions that cannot generate valid code

`validateEndpointDefinition` now rejects a validation that does not fit its field type: `email`, `url`, `uuid` and `regex` only on `String`, `min` and `max` only on `String`, `Integer` and `Float`, and none on `Boolean`, `Date`, `DateTime`, `Object` or `Array`. It also rejects `min` greater than `max`, a fractional bound on an `Integer` field, two `Object` fields on one level whose generated GraphQL type names collide (`address` and `Address`), and an endpoint with no top-level scalar field, which produced an empty sort enum. The new issue kinds are `validation_fit`, `name_collision` and `no_filterable_field`. Definitions that passed before can fail now.

### Fail instead of returning unformatted source

`generateCode` throws when prettier cannot format the generated source, instead of returning it unformatted. `generateInterface` throws `generateInterface requires exactly one root model` when no model is the root, instead of a `TypeError`.

### Reject unsafe `mutation.basePath` values

The endpoint schema now rejects a `mutation.basePath` that starts with `/`, contains a `.` or `..` segment, a backslash or a control character, or has `%2e` (any case) inside a segment. Keys such as `s3://bucket/x`, `a//b` and `warehouse/data/` stay valid and are used as written. `@lakeql/datasource` exports the shared check `findBasePathIssue`. The Trino storage write strategy runs the same check on the `basePath` it receives and throws before any file is uploaded.

## @lakeql/schema-generator@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/schema-generator@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/schema-generator@0.4.6

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/schema-generator

## 0.4.5

### Patch Changes

- Updated dependencies [eff63b4]
  - @lakeql/helpers@0.1.6

## 0.4.4

### Patch Changes

- bfcca1a: update dependencies
- Updated dependencies [bfcca1a]
  - @lakeql/helpers@0.1.5

## 0.4.3

### Patch Changes

- dec54a0: Improve CLI pull UX and harden code generation/error handling.

  - fix CLI argument parsing so `pull` executes instead of showing help
  - improve CLI error rendering with clearer contextual messages
  - remove implicit dotenv loading from CLI runtime (environment must be provided by caller)
  - add interactive pull task progress and generate config registry once per run
  - expand logger console helpers with `info` and `warning`
  - harden schema generation for invalid field names by central normalization in schema-generator
  - add/adjust regression tests for pull output and identifier handling

## 0.4.2

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3
- Updated dependencies [b48beff]
  - @lakeql/helpers@0.1.4

## 0.4.1

### Patch Changes

- 3ba4ef2: add missing endpoint check for minio

## 0.4.0

### Minor Changes

- 3d4e6c9: Add configurable partitioning support for write pipelines
  - Introduce `partitioning` and `partitioningFormat` options to mutation config
  - Support timestamp-based (default), field-based, custom format, and disabled partitioning modes
  - Add validation for custom partition format strings with date component extraction
  - Enrich schema and records with `load_timestamp` for timestamp-based partitioning
  - Generate flat paths when partitioning is disabled
  - Group records by partition field or custom format segments
  - Wire partitioning config through CLI generation and file-generator output

### Patch Changes

- 5c3c967: update dependencies
- Updated dependencies [5c3c967]
  - @lakeql/helpers@0.1.3

## 0.3.0

### Minor Changes

- abadd24: Add configurable storage adapter type (`s3` | `minio`) to the mutation pipeline. Credentials are read from standard environment variables per adapter (AWS*\* for S3, MINIO*\* for MinIO). The `bucket` field is now part of the per-endpoint mutation configuration alongside `basePath`. Generated `config.ts` exports a typed `storageConfig` object.

## 0.2.1

### Patch Changes

- 136670e: Hardened the generators by adding an explicit root-model guard, making mutation config handling treat empty mutation lists as disabled, and switching JSON schema generation to fail fast instead of silently swallowing invalid field definitions.

## 0.2.0

### Minor Changes

- c30f3d9: Add mutation pipeline support across the LakeQL stack.
  - **schema-generator**: Extend endpoint definition schema with optional `mutation` config (load strategy + base path) and per-field `options` (required, validations)
  - **cli**: Generate working mutation resolvers that invoke the write pipeline, generate Zod validation schemas from field options, display mutation config in `create-endpoint` summary, set `mutation: false` for pulled endpoints
  - **api/trino-client/create-app**: Dependency updates to support the new write pipeline integration

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- 2432512: Extract inline parameter types into named exported interfaces with JSDoc for improved API reference documentation
- Updated dependencies [450ba80]
- Updated dependencies [2432512]
  - @lakeql/helpers@0.1.2

## 0.1.1

### Patch Changes

- 974e04d: Add package README files
- Updated dependencies [974e04d]
  - @lakeql/helpers@0.1.1

## 0.1.0

### Minor Changes

- 12dd6ae: initial release

### Patch Changes

- Updated dependencies [12dd6ae]
  - @lakeql/helpers@0.1.0
