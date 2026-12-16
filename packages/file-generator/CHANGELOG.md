## @lakeql/file-generator@3.0.0-canary.1 (canary)

### BigInt and UnsignedInteger field types

`PrimitiveType` has two new values, `BigInt` and `UnsignedInteger`. After `lakeql pull`, Trino and Fabric `bigint` and ClickHouse `Int64`, `Int128`, `Int256`, `UInt64`, `UInt128` and `UInt256` are `BigInt` fields, and ClickHouse `UInt32` is an `UnsignedInteger` field. Integer types that fit 32 bits stay `Integer`. The GraphQL scalar of an affected field changes from `Int` to `BigInt` or `UnsignedInt`, and its filter type changes from `IntFieldComparison` to `BigIntFieldComparison` or `UnsignedIntFieldComparison`. Update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need two new cases. Endpoint files keep `Integer` until you run `lakeql pull` again. This replaces the `Integer` mapping of ClickHouse `Int64` to `Int256`.

### Decimal field type

`PrimitiveType` has a new value, `Decimal`. After `lakeql pull`, Trino `decimal` and `numeric`, Fabric `decimal`, `numeric`, `money` and `smallmoney`, and ClickHouse `Decimal`, `Decimal32`, `Decimal64`, `Decimal128` and `Decimal256` are `Decimal` fields. `double`, `real` and `float` stay `Float`. `Float` fields on `decimal` columns become `Decimal` after `lakeql pull`; the API sends a string with the scale of the column. Their filter type changes from `FloatFieldComparison` to `DecimalFieldComparison`, so update variable types in your queries. Custom tools with an exhaustive `switch` over `PrimitiveType` need a `Decimal` case. Endpoint files keep `Float` until you run `lakeql pull` again. This replaces the `Float` mapping of ClickHouse `Decimal`.

### Decimal scalar with string output

`@lakeql/api` registers a `Decimal` scalar. A `Decimal` field is always a string with the scale of its column in the response (`"12.50"`), so a client never sees a rounded number. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits. The resolver receives a `DecimalValue`, a new export of `@lakeql/datasource`. A longer number, a number with an exponent and any text that is not a plain decimal are rejected. Clients must read the value with `Number(value)` or a decimal library, and a code generator must map `Decimal` to `string`. Mutation fields take `Decimal` instead of `Float`. Filters use `DecimalFieldComparison`. Each adapter binds a filter value as text with a cast, never as a number: Trino renders `DECIMAL '<text>'`, Fabric casts the text to `decimal(P,S)`, ClickHouse binds `Decimal(P, S)`. A custom adapter that binds query values must handle `DecimalValue` (use `DecimalValue.is`).

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

## @lakeql/file-generator@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/file-generator@2.0.0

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

### Enforce documented read and write authorization in generated endpoints

Generated query fields now require both a signed-in user and a passing read rule, so a rule that denies access is no longer bypassed by logging in. Generated mutation fields now require a signed-in user and a matching Mutation rule, and are denied without one. Errors thrown by the write strategy are mapped to GraphQL errors the same way as query errors. Regenerate your endpoints to pick this up.

### Export generated object refs

Each generated `query-schema.ts` now exports the object reference of its types, so you can extend a pulled type with `builder.objectField`. The `create-registry` help text no longer claims that the registry makes `createPermission` type-safe.

### Reject definitions that cannot generate valid code

`validateEndpointDefinition` now rejects a validation that does not fit its field type: `email`, `url`, `uuid` and `regex` only on `String`, `min` and `max` only on `String`, `Integer` and `Float`, and none on `Boolean`, `Date`, `DateTime`, `Object` or `Array`. It also rejects `min` greater than `max`, a fractional bound on an `Integer` field, two `Object` fields on one level whose generated GraphQL type names collide (`address` and `Address`), and an endpoint with no top-level scalar field, which produced an empty sort enum. The new issue kinds are `validation_fit`, `name_collision` and `no_filterable_field`. Definitions that passed before can fail now.

### Fail instead of returning unformatted source

`generateCode` throws when prettier cannot format the generated source, instead of returning it unformatted. `generateInterface` throws `generateInterface requires exactly one root model` when no model is the root, instead of a `TypeError`.

### Reject duplicate and reserved filter field names

`generateQuerySchema` now throws when `filterFields` repeats a name or uses `and` or `or`, and it imports each filter comparison once when `filterTypes` repeats a type. Before, such input produced code with duplicate properties or imports.

## @lakeql/file-generator@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/file-generator@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/file-generator@0.2.0

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

### Refactor `getSelectFields` to use props interface

`getSelectFields` now accepts a single `GetSelectFieldProps` object instead of positional arguments. The generated code from the file-generator is updated accordingly.

```ts
// Before
getSelectFields(info, true)

// After
getSelectFields({ graphqlInfo: info, withNodes: true })
```

# @lakeql/file-generator

## 0.1.12

### Patch Changes

- e0329fb: Fix query schema generation so `transformFields` no longer emits duplicate object keys for repeated mappings, and type generated empty `transformFields`/`dateFields` constants explicitly to avoid TypeScript inference errors.

## 0.1.11

### Patch Changes

- Updated dependencies [eff63b4]
  - @lakeql/helpers@0.1.6
  - @lakeql/schema-generator@0.4.5

## 0.1.10

### Patch Changes

- bfcca1a: update dependencies
- Updated dependencies [bfcca1a]
  - @lakeql/helpers@0.1.5
  - @lakeql/schema-generator@0.4.4

## 0.1.9

### Patch Changes

- Updated dependencies [dec54a0]
  - @lakeql/schema-generator@0.4.3

## 0.1.8

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3
- Updated dependencies [b48beff]
  - @lakeql/helpers@0.1.4
  - @lakeql/schema-generator@0.4.2

## 0.1.7

### Patch Changes

- Updated dependencies [3ba4ef2]
  - @lakeql/schema-generator@0.4.1

## 0.1.6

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
  - @lakeql/helpers@0.1.3

## 0.1.5

### Patch Changes

- Updated dependencies [abadd24]
  - @lakeql/schema-generator@0.3.0

## 0.1.4

### Patch Changes

- 136670e: Hardened the generators by adding an explicit root-model guard, making mutation config handling treat empty mutation lists as disabled, and switching JSON schema generation to fail fast instead of silently swallowing invalid field definitions.
- Updated dependencies [136670e]
  - @lakeql/schema-generator@0.2.1

## 0.1.3

### Patch Changes

- Updated dependencies [c30f3d9]
  - @lakeql/schema-generator@0.2.0

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- 2432512: Extract inline parameter types into named exported interfaces with JSDoc for improved API reference documentation
- Updated dependencies [450ba80]
- Updated dependencies [2432512]
  - @lakeql/schema-generator@0.1.2
  - @lakeql/helpers@0.1.2

## 0.1.1

### Patch Changes

- 974e04d: Add package README files
- Updated dependencies [974e04d]
  - @lakeql/helpers@0.1.1
  - @lakeql/schema-generator@0.1.1

## 0.1.0

### Minor Changes

- 12dd6ae: initial release

### Patch Changes

- Updated dependencies [12dd6ae]
  - @lakeql/helpers@0.1.0
  - @lakeql/schema-generator@0.1.0
