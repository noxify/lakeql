## @lakeql/sql-read-strategy@3.0.0-canary.1 (canary)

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

## @lakeql/sql-read-strategy@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/sql-read-strategy@2.0.0

### Invalid input reaches clients as BAD_USER_INPUT

Failed argument validations and `DataSourceValidationError`s, such as a `perPage` above the limit, were masked as `Unexpected error.` with status 500. They now reach the client as a `BadUserInputError` with code `BAD_USER_INPUT`, status 400 and their message. A `DataSourceValidationError` also sends its `field` in `extensions.field`. The error log entry is a warning with category `validation`.

### Adapter mismatch is a server error

The read-time adapter mismatch check in the SQL read strategy now throws a plain `Error` instead of a `DataSourceValidationError`, so clients see a masked server error instead of the internal adapter names.

### Paging bounds and limit configuration are checked

`validatePaging` now rejects a `page` that is not a safe integer, or whose offset `(page - 1) * perPage` is not a safe integer, and throws a `RangeError` for a `maxPerPage` that is not a positive safe integer instead of turning the cap off. `createSqlReadStrategy` checks `defaultPerPage` and `readValidation.maxPerPage` when it is created and rejects a `totalCount` from the normalizer that is not a non-negative safe integer. The Trino dialect `pagination` rejects a limit or offset that is not a non-negative safe integer, and the CTE response normalizer rejects a total record count above `Number.MAX_SAFE_INTEGER`.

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

### Fix paging from the second page on

A query for page 2 or later no longer carries two `OFFSET` clauses, which T-SQL rejects. The offset is written once, and the first page still starts with `OFFSET 0 ROWS`.

### Reject a missing or empty `sorting`

A SQL read with a missing or empty `sorting` now fails with a 400 `DataSourceValidationError` (`field: "sorting"`) before any query is built. T-SQL cannot page without `ORDER BY`, and unsorted pages are not stable on any backend. This also applies to Trino: a client that sent `sorting: []` used to get unsorted pages and now gets a 400.

### Reject a default page size above the maximum at creation

`createSqlReadStrategy` now throws a `RangeError` when `defaultPerPage` is larger than `readValidation.maxPerPage`. Before, the strategy was created and the first read without `perPage` failed. Setting only `maxPerPage` still works.

## @lakeql/sql-read-strategy@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/sql-read-strategy@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
