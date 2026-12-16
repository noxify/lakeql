## @lakeql/query-builder@3.0.0-canary.1 (canary)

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

### Exact decimals on the read path

ClickHouse sets `output_format_json_quote_decimals`, so decimals arrive as exact strings. Fabric selects each `Decimal` column as text under the alias `__lakeql_d_<column>` through the new optional `QueryDialect.decimalToText`, and the response normalizer (`textAliasPrefix`) renames it back; a sort field keeps its raw column for `ORDER BY`. Trino needs no change. The response transformer checks decimal text and fills it up to the scale, rejects a number or `bigint` in a `Decimal` field, turns decimal text in a `Float` field into a number and rejects decimal text with a fraction in an `Integer` field. A ClickHouse map in the `object` form (the adapter default) that holds `Decimal` values delivers text instead of numbers without a `pull`; the text is not padded to the scale (`"1.5"`, not `"1.50"`). Use the `entries` form for typed, padded values. The Fabric path is not verified against a real Fabric yet.

## @lakeql/query-builder@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/query-builder@2.0.0

### More client errors reach the caller with the right status

Errors the caller can fix now reach the client as `BAD_USER_INPUT` with status 400 and their message, instead of a masked 500: Trino write values that do not match their field, rows longer than `maxStatementLength`, missing or invalid partition fields, and queries that select no field inside `nodes`. `handleErrorResponse` passes a `GraphQLError` through unchanged.

### Access denials and failing token resolvers

A Trino `PERMISSION_DENIED` error is now category `auth`, so the client gets `Permission denied` with status 403 instead of `Query failed` with 400. A token or identity resolver that throws leaves the request unauthenticated: protected fields answer 401, and the exact error is logged at `warn`.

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

### Every operator of a filter field and every key of a filter object now applies

`generateQuery` used to read only the first operator of a field and only the first key of an object that holds several groups, so `{ total: { gte: "100", lte: "500" } }` filtered on `gte` alone and a second group such as an `or` next to an `and` was dropped. Every operator and every key now holds. A field with no operator, or a `null` on an operator other than `eq` and `neq`, is no condition. Before, `{ total: {} }` threw a `TypeError`.

### `like` matches the value as written

`like`, `notLike` and the anchored variants escape `%`, `_` and `\` in the value and add `ESCAPE '\'`, so `like: "50%"` finds the text `50%` and no longer every value that starts with `50`. A `[` is not escaped, so it still starts a character class on T-SQL.

### `eq: null` and `neq: null` become `IS NULL` and `IS NOT NULL`

They compiled to `= NULL` and `!= NULL`, which no row satisfies.

### Group keys are case insensitive in the normalizers

`normalizeUserQuery` and `normalizeFilter` accept `AND` and `OR` like the query builder does, split their entries the same way, and return lower-case keys. Before, `{ AND: [{ a, b }] }` kept only `a`. `generateQuery` normalizes the filter once and builds both CTEs from the result.

### Fix paging from the second page on

A query for page 2 or later no longer carries two `OFFSET` clauses, which T-SQL rejects. The offset is written once, and the first page still starts with `OFFSET 0 ROWS`.

### Reject a missing or empty `sorting`

A SQL read with a missing or empty `sorting` now fails with a 400 `DataSourceValidationError` (`field: "sorting"`) before any query is built. T-SQL cannot page without `ORDER BY`, and unsorted pages are not stable on any backend. This also applies to Trino: a client that sent `sorting: []` used to get unsorted pages and now gets a 400.

### Reject control characters in Trino string values with a 400

A string value with a control character (for example a newline or tab) in a read filter or an insert write on a Trino data source no longer fails with a 500 "Unexpected error". The request is now rejected with a 400 that names the field, because Trino receives values as SQL literals. The new `rejectControlCharsInValue` helper in `@lakeql/datasource` raises this error.

Fabric binds every filter value as a parameter, so a Fabric read filter accepts such values and matches them, for example a description that contains line breaks. A query dialect declares this with the new optional `bindsStringValues` flag of `QueryDialect`; without it, the query builder rejects control characters in filter values.

### An empty `in` or `notIn` list no longer breaks the query

`{ in: [] }` and `{ notIn: [] }` compiled to `"a" in ()` and `"a" not in ()`, which neither Trino nor T-SQL accepts, so the query failed at the database. An empty `in` list now matches no row (`1 = 0`) and an empty `notIn` list matches every row (`1 = 1`), on every dialect. The condition stays in the filter, so `in: []` does not turn into "match all".

### An unknown filter operator throws

`getFieldQuery` and `generateQuery` used to compile an operator they do not know into an equality, so `{ status: { typo: "x" } }` meant `status = 'x'`. They now throw an `Error` that names the operator, `Unknown filter operator "typo"`. The GraphQL comparison input types only allow known operators, so this only affects direct callers of the query builder.

### `normalizeFilter` no longer accepts a missing filter

`normalizeFilter(null)` and `normalizeFilter(undefined)` used to return their input. `Where` is not nullable, so they now throw like `normalizeUserQuery` does.

### Read queries with fragments, `__typename` and directives

`getSelectFields` now follows fragment spreads and inline fragments, merges repeated `nodes` selections, leaves out `__typename` and honors `@skip` and `@include` with their variables. Queries from clients that add `__typename` by default, such as Apollo, or that use fragments, no longer fail with an unknown field or a TypeError. Queries without these constructs return the same fields as before.

### Read Fabric dates after 2038, with milliseconds

Date and timestamp columns on Fabric are converted to epoch seconds with `DATEDIFF_BIG(MILLISECOND, ...) / 1000.0`. Values after 2038 no longer fail with an arithmetic overflow error, and the whole range from year 1 to 9999 works. The value keeps milliseconds, as on Trino, instead of whole seconds, so rows within the same second no longer tie when a query sorts by a date field. Microseconds are still cut.

The `toUnixTimestamp` contract of `QueryDialect` now states that the expression must reach the response as a JavaScript number, because a driver may return a 64-bit integer as a string.

## @lakeql/query-builder@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/query-builder@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/query-builder@0.2.0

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

# @lakeql/query-builder

## 0.1.5

### Patch Changes

- bfcca1a: update dependencies

## 0.1.4

### Patch Changes

- b48beff: Improve JSDoc documentation for public interfaces

  - Added doc comments to `ApiServer` and `Context` interface members
  - Documented `SortInput`, `PagingInput` fields and `generateQuery` return value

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
