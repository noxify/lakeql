## @lakeql/trino-client@3.0.0-canary.1 (canary)

### Exact reading of 64-bit integers

`@lakeql/trino-client` reads each response with a JSON reader that uses the source text of every number, so a `bigint` above 2^53 is returned exactly as a JavaScript `bigint` instead of being rounded without an error. The package now requires Node.js 24 or newer (`engines.node`) and throws a clear error on a runtime without `JSON.parse` source text access. The ClickHouse adapter no longer throws for an integer above 2^53; it returns a `bigint`. The response transformer makes the value match the field type: a `BigInt` field is a string, an `UnsignedInteger` field a number, a `Float` field is rounded, and an `Integer` field fails with an error that names the field and points to `lakeql pull`.

## @lakeql/trino-client@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/trino-client@2.0.0

### Validate retry configuration

`withRetry` no longer skips the query when `maxRetries` is `undefined`; unset fields now use the defaults. Invalid numbers (negative, fractional or NaN `maxRetries`, negative or NaN delays, `initialDelay` above `maxDelay`) now throw a client error before the query runs.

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

### Runtime fixes

`graphqlPath` is now honored by the GraphQL server, so a custom path no longer answers 404. A synchronous throw in the `onError` hook is swallowed like a rejected promise. Streaming a Trino result checks the abort signal before every row. `create-lakeql-app --dry-run` writes nothing.

### The App Image Runs From `dist` Alone

The scaffolded app now bundles `lakeql.config.ts` into `dist/lakeql.config.mjs`, next to `dist/src`, and starts `dist/src/index.mjs`. The template Dockerfile copies only `dist`, `node_modules` and `package.json`, and the container starts. Before, the image had no config and the server failed at startup.

`createLakeQLApp` accepts a `configDir` option, the directory `loadConfig()` searches for the config. The scaffolded entry file sets it one level above itself, so the same code finds the config in development and in a build, from any working directory.

`loadConfig()` reports a missing config as `No config file found`, instead of an unsupported `.config` extension.

### Remove `TrinoClient.createTable` and `TrinoClient.dropTable`

`TrinoClient.createTable` and `TrinoClient.dropTable` are removed, together with the `CreateTableProps`, `ColumnDefinition` and `DropTableProps` types of `@lakeql/trino-client`. The `ColumnDefinition` type of `@lakeql/datasource` is not affected. No LakeQL package used the removed methods. To create or drop a table, send your own statement with `client.query` and quote identifiers yourself.

### `timeout` bounds the whole query

The `timeout` option of `TrinoClient` applied to each HTTP request instead of the query. Trino answers every result-page request quickly while a query runs, so a slow query never timed out. `timeout` now bounds the whole query, from the initial request to the last result page. For `stream`, it includes the time the caller spends between rows.

A query that exceeds it throws a `TrinoTimeoutError` with the query id, and the client cancels the query on Trino. A timeout is not retried. The Trino adapter reports it as a `timeout` data-source error, as before. Queries that ran longer than `timeout` and used to succeed now fail.

### Cancel a stopped query on Trino

When a caller aborted a query with its `signal`, the client threw a `TrinoCancellationError`, but Trino kept running the query. The same happened when a `stream` loop ended early with `break`. The client now cancels the query on Trino in both cases, as it does for a `timeout`.

An abort or a timeout that hit while a large result page was downloading threw the raw abort reason instead of a `TrinoCancellationError` or `TrinoTimeoutError`, and the query kept running. Both now throw the client error and cancel the query.

### Reject names that differ only by case

The Trino write strategies and `TrinoDataSource.createTable` accepted two columns whose names differ only by case, such as `City` and `city`. Trino refuses such top-level columns at `CREATE TABLE`, and for nested fields Hive creates a table that no write can fill. The checks now reject such names before a table is created or a file is uploaded.

### Cancel impersonated Trino queries

A query that times out, is aborted, or whose stream you leave early is now cancelled on Trino when it runs as another user through `impersonateAs` (`trinoUserImpersonation`). Before, the client cancelled via `DELETE /v1/query/{queryId}`, which Trino rejects with 403 unless the service user may kill other users' queries, so the query kept running on the cluster. The client now cancels via `DELETE` on the query's current `nextUri`, which Trino allows for the client running the query. `cancelQuery` and `cancelAllQueries` use the same path for queries the client is running. For an untracked query id, `cancelQuery` still uses `DELETE /v1/query/{queryId}`.

### Reject an invalid `impersonateAs` before the request

A `TrinoClient` query or stream with an `impersonateAs` value that is only whitespace or contains characters outside Latin-1 (or control characters) now fails at once with a `TrinoClientError` with status 400. Before, such a value was retried about 7 seconds and reported as a network error, or sent as an empty `X-Trino-User`. On the API this is a 400 `QUERY_ERROR`.

### Classify only fetch failures as network errors

`classifyTrinoError` returns a `NetworkError` only for the `TypeError` that `fetch` throws on a failed request. Any other `TypeError` is now reported as an unknown query error.

### Retry Fabric network errors by error code

`withRetry` in `@lakeql/fabric-client` no longer retries on error message text such as `ECONNRESET`. It retries an error whose `code`, or whose `cause`'s `code`, is `ECONNRESET`, `ECONNREFUSED` or `ETIMEDOUT`, and never a `FabricQueryError`. `FabricClientError` accepts an optional `cause` through a third `options` argument, and connection errors now carry it.

### Large Result Pages No Longer Throw In query()

`query()` no longer fails with a `RangeError` when Trino returns a very large page of rows (on the order of 100,000 rows or more). Results for small pages are unchanged.

### Quote identifiers in generated SQL

`schemas`, `tables`, `views` and `columns` now quote catalog, schema and table names with double quotes (an embedded double quote is doubled), so names such as `my-catalog` work. The schema filter in `tables` and `views` is escaped as a string literal.

### Encode the query id in `cancelQuery`

`cancelQuery` now percent-encodes the query id in the request path, so an id containing `/`, `?` or `#` can no longer reach another Trino endpoint. Ids Trino issues are unaffected.

### Reject a nextUri on another origin

The Trino client sends your credentials to every `nextUri` it follows. It now throws a `TrinoClientError` when a `nextUri` has another origin than `host` and `port`, instead of sending the request. This breaks setups where a proxy fronts the coordinator and the coordinator returns an internal host in `nextUri`. Add that origin to the new `allowNextUriOrigins` list, in the `TrinoClient` options or in the data source `connection`. The error message names the option. A `nextUri` that is not an absolute URL also throws.

### Retry the initial statement request on 429 and 503 only

The initial `POST /v1/statement` is no longer retried on 500, 502 and 504, because the coordinator may already have accepted the statement and a retry could run an `INSERT` twice. Requests for further result pages keep retrying on 429, 500, 502, 503 and 504. A 503 from a proxy can still repeat a statement that the coordinator accepted.

## @lakeql/trino-client@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/trino-client@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/trino-client@0.5.0

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

### Rename generic type parameter `<T>` to `<TRow>`

Renamed the generic type parameter across `TrinoClient` methods, `QueryResult`, and `QueryProps` from `<T>` to `<TRow>` for clarity.

### Add JSDoc documentation to error classes

All error classes (`TrinoClientError`, `TrinoQueryError`, `TrinoTimeoutError`, `TrinoCancellationError`) now have documented constructor parameters.

# @lakeql/trino-client

## 0.4.1

### Patch Changes

- bfcca1a: update dependencies

## 0.4.0

### Minor Changes

- de184c3: Add `asObject` option to `columns()` method for returning typed objects instead of raw tuples

  The `columns()` method now accepts an optional `asObject: true` parameter that returns `ColumnInfo[]` objects with named properties (`name`, `type`, `extra`, `description`) instead of raw `[string, string, string, string]` tuples. The default behavior (raw tuples) remains unchanged.

## 0.3.1

### Patch Changes

- 5c3c967: update dependencies

## 0.3.0

### Minor Changes

- c30f3d9: Add mutation pipeline support across the LakeQL stack.
  - **schema-generator**: Extend endpoint definition schema with optional `mutation` config (load strategy + base path) and per-field `options` (required, validations)
  - **cli**: Generate working mutation resolvers that invoke the write pipeline, generate Zod validation schemas from field options, display mutation config in `create-endpoint` summary, set `mutation: false` for pulled endpoints
  - **api/trino-client/create-app**: Dependency updates to support the new write pipeline integration

## 0.2.0

### Minor Changes

- 9c7ff16: Rewrite `@lakeql/trino-client` from `got` to native `fetch`.

  **Breaking changes:**
  - Removed `gotOpts` property from `QueryProps` — use `signal` for abort control instead
  - Removed `got`, `@hapi/bourne`, and `@t3-oss/env-core` as dependencies (zero runtime deps now)

  **New features:**
  - `stream()` — async generator that yields rows one at a time as pages are fetched
  - `cancelQuery(queryId)` — cancels a running query via DELETE
  - `cancelAllQueries()` — cancels all in-flight queries tracked by this client
  - `getActiveQueries()` — returns IDs of all currently active queries
  - `transform` prop on `QueryProps` — map raw row arrays to typed objects
  - `signal` (AbortSignal) support for query cancellation
  - Configurable retry with exponential backoff (`RetryConfig`)
  - `TrinoCancellationError`, `TrinoTimeoutError` error classes

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- 2432512: Extract inline parameter types into named exported interfaces with JSDoc for improved API reference documentation

## 0.1.1

### Patch Changes

- 974e04d: Add package README files

## 0.1.0

### Minor Changes

- 12dd6ae: initial release
