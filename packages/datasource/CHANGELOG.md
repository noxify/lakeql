## @lakeql/datasource@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/datasource@2.0.0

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

### Type names such as `constructor` map to String

An engine type named `constructor` or `__proto__` now falls back to `String` instead of returning an inherited object member. The Hive table manager also uses the default `s3a://` scheme for such adapter names.

### Reject control characters in Trino string values with a 400

A string value with a control character (for example a newline or tab) in a read filter or an insert write on a Trino data source no longer fails with a 500 "Unexpected error". The request is now rejected with a 400 that names the field, because Trino receives values as SQL literals. The new `rejectControlCharsInValue` helper in `@lakeql/datasource` raises this error.

Fabric binds every filter value as a parameter, so a Fabric read filter accepts such values and matches them, for example a description that contains line breaks. A query dialect declares this with the new optional `bindsStringValues` flag of `QueryDialect`; without it, the query builder rejects control characters in filter values.

### Remove `TypeMapper.toEngineType`

`TypeMapper` maps engine types to LakeQL primitive types only. `toEngineType` is removed from the interface, from `trinoTypeMapper` and from `fabricTypeMapper`, and `createTypeMapper` no longer takes a `toEngine` table. No LakeQL package called `toEngineType`, and the Trino adapter builds its DDL types from the column type tree instead. A custom adapter that implements `TypeMapper` can drop its `toEngineType` method, and a `createTypeMapper` call drops its `toEngine` argument.

### Reject unsafe `mutation.basePath` values

The endpoint schema now rejects a `mutation.basePath` that starts with `/`, contains a `.` or `..` segment, a backslash or a control character, or has `%2e` (any case) inside a segment. Keys such as `s3://bucket/x`, `a//b` and `warehouse/data/` stay valid and are used as written. `@lakeql/datasource` exports the shared check `findBasePathIssue`. The Trino storage write strategy runs the same check on the `basePath` it receives and throws before any file is uploaded.

## @lakeql/datasource@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/datasource@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
