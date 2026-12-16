## @lakeql/storage@3.0.0-canary.1 (canary)

### Writing Decimal fields

The write paths keep decimals exact. The JSON Schema of a decimal is `{ "type": "string", "format": "decimal", "precision": p, "scale": s }`, and `generateJsonSchema` and `fieldPrimitiveToJsonSchema` return a string with `format: "decimal"` instead of `number`. Parquet writes `DECIMAL(p, s)` on `INT32`, `INT64` or `FIXED_LEN_BYTE_ARRAY` by precision, up to 38 digits, with the unscaled value as a `bigint`. `ColumnTypeNode` has the leaf `{ kind: "decimal", precision, scale }`; code that tests `type.kind !== "scalar"` to find nested columns must treat `decimal` as a leaf. The Trino insert renders a typed `CAST` after checking the digits, the ClickHouse insert accepts `DecimalValue`, and a value with too many fraction or integer digits is an error, never rounded. Partitioning by a `Decimal` column writes the text padded to the scale (`price=12.50`); `generateCustomPartitionPath` and `groupRecordsByCustomPartition` of `@lakeql/storage` take an optional last parameter `partitionColumns`, and without it a `DecimalValue` is rejected as before. Changing a field from `Float` to `Decimal` on a table that LakeQL writes is a schema change of the table (Hive does not read `DOUBLE` as `decimal`): migrate the data or rebuild the table.

## @lakeql/storage@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/storage@2.0.0

### More client errors reach the caller with the right status

Errors the caller can fix now reach the client as `BAD_USER_INPUT` with status 400 and their message, instead of a masked 500: Trino write values that do not match their field, rows longer than `maxStatementLength`, missing or invalid partition fields, and queries that select no field inside `nodes`. `handleErrorResponse` passes a `GraphQLError` through unchanged.

### Access denials and failing token resolvers

A Trino `PERMISSION_DENIED` error is now category `auth`, so the client gets `Permission denied` with status 403 instead of `Query failed` with 400. A token or identity resolver that throws leaves the request unauthenticated: protected fields answer 401, and the exact error is logged at `warn`.

### Auto-Fill Fields and Endpoint Schema Version 2.0

Endpoint definitions declare a write timestamp on a field with `options.autoFill: "write_timestamp"`. The field must be a top-level `DateTime` field under an enabled `append` or `full_load_append` mutation with the storage write method. Every write populates it server-side, together with its derived `<column>_year` and `<column>_month` companion columns. The query type and the table expose all three; the mutation input leaves them out. The schema rejects auto-fill on any other field type, on nested fields, with `full_load`, and without an enabled mutation. It rejects partition segments that reference a companion column; use the component form of the primary field (`load_timestamp:year`) instead.

The endpoint schema version is `"2.0"` (`ENDPOINT_SCHEMA_VERSION`, with an `isSupportedVersion` helper). `"1.0"` definitions and `partitioning: true` are rejected, and there is no compatibility shim. The shared helpers `deriveAutoFillColumns`, `autoFillCompanionNames`, `findReservedNameCollisions` and `AUTO_FILL_WRITE_TIMESTAMP` are exported from `@lakeql/schema-generator/endpoint-schema`.

`DataSourceWriteConfig` in `@lakeql/datasource` has an optional `autoFillFields` entry, so adapters forward auto-fill directives to the write pipeline. The write pipeline no longer partitions by an implicit write timestamp. Every `append` and `full_load_append` with `autoFillFields` stamps each named field and its companions from one shared write clock, whether partitioning is on or off; only the partition path depends on `partitioning`. An `append` that partitions over an auto-fill field succeeds although the records do not carry that field, because the field is populated before the records are grouped. `enrichJsonSchemaWithAutoFill` and `injectAutoFillValues` replace `enrichJsonSchemaWithTimestamp` and `injectLoadTimestamp`.

### Partition Segments: Bare Names and Date Components

A bare partition name such as `region` partitions by the raw field value (`region=EU`), for every field type. The mode that turned a bare name into a `year=/month=/day=` path is removed, together with `partitioningFormat`.

`Date` and `DateTime` fields are valid partition segments only with a component, for example `event:year/event:month/event:day`. A `Date` field accepts `year`, `month` and `day` (`datePartitioningComponents`); `hour`, `minute` and `second` need a `DateTime` field. A bare date segment, a component on a non-date field, or a time component on a `Date` field is rejected with a message that names the fix. A definition that still sets `mutation.partitioningFormat` fails validation with a migration hint.

`@lakeql/schema-generator` drops `partitioningFormats`, `PartitioningFormat` and `MutationConfig.partitioningFormat`, and renames `validatePartitioningFormat` to `validatePartitioningString`. `@lakeql/storage` drops `generatePartitionPath`, `groupRecordsByPartition`, `WritePipelineConfig.partitioningFormat` and the `"field"` partition mode. `PartitionMode` is `"disabled" | "custom"`. `@lakeql/datasource`, `@lakeql/file-generator`, the CLI and the Trino write strategy no longer carry `partitioningFormat`.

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

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Partition values are escaped in the directory name

A partition by a plain column wrote the raw value into the path, so a value such as `EU/West` added a directory level, `..` and `=` changed how the path reads, and a value with a line break broke the key. The value is now escaped the way Hive does it: reserved characters become `%` and their two-digit hex code, so `EU/West` is written as `region=EU%2FWest`. Trino and other Hive readers decode it again. Values without a reserved character, including umlauts and spaces, keep the same path. Files written earlier under a raw value that contains a reserved character stay where they are and are not found under the new path.

### Partition dates must exist in the calendar and are read as UTC

`parseISODate` rounded a day that the calendar does not have to the next valid one, so `2026-02-30` was written to the partition of 2 March. It now returns `null` for such a value and for a time that does not exist (`24:00`), and a date partition segment reports it as `invalid_date`. A datetime without an offset (`2026-06-15T10:30:00`) was read in the time zone of the server, so the same value could land in a different day directory on another machine. It is now read as UTC. The GraphQL `Date` and `DateTime` scalars already reject both forms, so this applies to callers that use `@lakeql/storage` directly.

### Empty batch no longer wipes the table on full_load

`executeWritePipeline` now treats an empty `records` array as a no-op for `full_load` and `full_load_append`, like the insert strategy. The table is not recreated and existing files are not deleted.

### Safer table locations, shadow names and `full_load` cleanup

`full_load` in `@lakeql/storage` now lists the `latest.<ext>/` directory with a trailing slash, so sibling keys such as `latest.parquet.bak/x` are no longer deleted as old files. In `@lakeql/adapter-trino`, the external table location is joined with exactly one slash, so a prefix like `s3a://b/` no longer produces `s3a://b//...`. Retained shadow tables get millisecond resolution plus a counter in their name, so two recreations in the same second no longer collide. The `autoCreateTable` doc now says that `full_load` always uses a pending-table swap.

### One date-time rule for Parquet writes and Trino inserts

Date-time strings are now parsed as strict ISO 8601, the same way partition paths already are. A datetime without an offset is read as UTC, so the stored value no longer depends on the server time zone. An impossible day such as `2026-02-30`, or a string that is not ISO 8601 (`"1"`, `"Mar 5"`, `"2026-01-01 00:00:00"`), is rejected with a `DataSourceValidationError` that names the column, instead of being rolled over or guessed.

A `Date` value in a `format: "date"` column is now written as `YYYY-MM-DD` in UTC instead of failing the whole write.

`@lakeql/parquet` now exports `parseISODate` and depends on `@lakeql/datasource`.

### Partitioned storage writes are readable in Trino

A storage write with `partitioning` (an `append`, or the `_all` table of a `full_load_append`) wrote its files into `<name>=<value>` directories, but created the Trino table without partition columns and registered no partitions. The mutation succeeded, yet the table returned no rows. The table now declares one partition column per segment (a bare segment keeps its field's type, a date component such as `year` is a `VARCHAR`), and the strategy registers the partitions with `system.sync_partition_metadata` after every table recreation.

A layout that a table cannot declare now fails before anything is uploaded: two segments that write the same directory name (for example `event_date:year/other_date:year`), or a date component named like a data column. Registering partitions takes longer the more partition directories a table has, because the table is recreated on every write. See the partitioning docs for numbers.

### Lower-case partition directory names

A bare partition segment now writes its directory with the column name in lower case, as Hive does: the column `Region Code` writes `region code=EU` instead of `Region Code=EU`. The value keeps its case. Trino did not read a mixed-case directory whose name also contains a space or another special character, so such a partitioned table returned no rows. Columns that are already lower case write the same directories as before. Files that earlier writes put into mixed-case directories are not read by the new table; move them to the lower-case directory or write them again.

### Failed partitioned uploads are rolled back, failed cleanups are reported

When an upload fails in the middle of a partitioned write, the files that call already uploaded are removed and a warning is logged, so a retry does not write a partition twice.

When the delete of the old files fails after the table was recreated, it is retried once. If it fails again, the write throws a `WritePipelineError` with phase `cleanup` and `committed: true`, and an error log lists the leftover files. Until the next successful write, `latest` serves the old and the new rows.

The API answers this case with status 500, code `WRITE_CLEANUP_FAILED` and the message "Data written, old files could not be removed. Do not resend."

### Lone surrogates and non-primitive partition values are rejected

A string with a lone surrogate (for example `"\ud800"`) is now rejected with a 400 `DataSourceValidationError` that names the column, instead of being stored as U+FFFD. The same check applies to partition values, where two different values used to share one directory.

A partition value that is not a string, number, `bigint` or boolean (an array, an object, or a `Date` for a segment without a date component) is rejected with a `PartitionFieldError` with reason `invalid_value`. Date components are unchanged.

## @lakeql/storage@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/storage@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
