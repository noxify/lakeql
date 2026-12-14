## @lakeql/fabric-client@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/fabric-client@2.0.0

### Validate retry configuration

`withRetry` no longer skips the query when `maxRetries` is `undefined`; unset fields now use the defaults. Invalid numbers (negative, fractional or NaN `maxRetries`, negative or NaN delays, `initialDelay` above `maxDelay`) now throw a client error before the query runs.

### Filtered Reads Work on Trino and Fabric

A query with a filter value no longer fails. Filter values were dropped before the query reached the engine, so Trino answered with `SYNTAX_ERROR` and Fabric with an undeclared variable. They are sent as bind parameters now: Fabric binds them as TDS request parameters, and Trino runs the statement as `EXECUTE IMMEDIATE ... USING` with type-aware literals. Values are never spliced into the statement text.

### Sorting Is Honoured

Rows came back in the order the engine joined them, not in the requested `sorting`. The outer select of the read query orders by the same columns now, and a sort field that is not selected can still be sorted by.

### DateTime Values on the Trino Insert Write Method

The insert write method writes a `DateTime` value as a `TIMESTAMP` literal. It sent the ISO string as text before, which Trino rejected with `TYPE_MISMATCH`. A value that is not a valid date-time fails with a message that names the column.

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

### Reject an invalid `impersonateAs` before the request

A `TrinoClient` query or stream with an `impersonateAs` value that is only whitespace or contains characters outside Latin-1 (or control characters) now fails at once with a `TrinoClientError` with status 400. Before, such a value was retried about 7 seconds and reported as a network error, or sent as an empty `X-Trino-User`. On the API this is a 400 `QUERY_ERROR`.

### Classify only fetch failures as network errors

`classifyTrinoError` returns a `NetworkError` only for the `TypeError` that `fetch` throws on a failed request. Any other `TypeError` is now reported as an unknown query error.

### Retry Fabric network errors by error code

`withRetry` in `@lakeql/fabric-client` no longer retries on error message text such as `ECONNRESET`. It retries an error whose `code`, or whose `cause`'s `code`, is `ECONNRESET`, `ECONNREFUSED` or `ETIMEDOUT`, and never a `FabricQueryError`. `FabricClientError` accepts an optional `cause` through a third `options` argument, and connection errors now carry it.

### Report request timeouts and aborts during connect correctly

A request that hits the 30 s timeout now rejects with `FabricTimeoutError` instead of a generic query error, and it is not retried. A query whose signal aborts while the connection is opening now rejects with `FabricCancellationError` instead of running and returning rows.

## @lakeql/fabric-client@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/fabric-client@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
