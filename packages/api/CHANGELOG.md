## @lakeql/api@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

### BigInt scalar with string output

`@lakeql/api` registers its own `BigInt` scalar. A `BigInt` field is always a string in the response (`"9223372036854775807"`), so its type never depends on the size of the value. Input is an integer literal, a string of digits, or a number up to 2^53-1, and the resolver receives a JavaScript `bigint`. A number above 2^53-1 and text that is not an integer are rejected. The scalar writes no `console.warn` message and changes no global. Clients must call `BigInt(value)` or `Number(value)`, and a code generator must map `BigInt` to `string`. Remove a global `GraphQLInt` serialize patch, which is no longer needed.

### UnsignedInt scalar

`UnsignedInteger` fields use the new `UnsignedInt` scalar: a JSON number from 0 to 2^53-1 with strict parsing. Negative numbers, fractions, strings such as `"42"` and `"12abc"` and values above 2^53-1 are rejected. A code generator must map `UnsignedInt` to `number`. Generated mutation inputs use the scalar for `UnsignedInteger` and `BigInt` fields.

### Exact filter values for 64-bit integers

A `BigInt` filter value stays a JavaScript `bigint` up to the adapter. Trino sends `CAST(<digits> AS bigint)`, Fabric binds the decimal string and compares `cast(@n as bigint)`, and ClickHouse binds `Int128`, `Int256` or `UInt256` by the size of the value. A value outside the integer range of the data source fails before the query runs. A `number` value (`Int`, `UnsignedInt`) is bound as before. Clients that used `IntFieldComparison` as a variable type for a field that is now `BigInt` must use `BigIntFieldComparison`.

### Decimal scalar with string output

`@lakeql/api` registers a `Decimal` scalar. A `Decimal` field is always a string with the scale of its column in the response (`"12.50"`), so a client never sees a rounded number. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits. The resolver receives a `DecimalValue`, a new export of `@lakeql/datasource`. A longer number, a number with an exponent and any text that is not a plain decimal are rejected. Clients must read the value with `Number(value)` or a decimal library, and a code generator must map `Decimal` to `string`. Mutation fields take `Decimal` instead of `Float`. Filters use `DecimalFieldComparison`. Each adapter binds a filter value as text with a cast, never as a number: Trino renders `DECIMAL '<text>'`, Fabric casts the text to `decimal(P,S)`, ClickHouse binds `Decimal(P, S)`. A custom adapter that binds query values must handle `DecimalValue` (use `DecimalValue.is`).

### Precision and scale of Decimal fields

A `Decimal` field has the options `precision` and `scale` (both or neither, `1 <= precision <= 76`, `0 <= scale <= precision`), also on `Decimal` array items. `lakeql pull` fills them. They are required on every `Decimal` field of an endpoint with an enabled mutation. The primitive leaf of `ParsedColumnType` and `EndpointFieldNode` carry optional `precision` and `scale`. The Fabric `columns()` reports `decimal(18,2)` where it reported `decimal`. `DataSourceCapabilities` has an optional `decimal: { maxPrecision }` (Trino and Fabric 38, ClickHouse 76), the generated `config` module exports `maxDecimalPrecision`, and the startup check of `@lakeql/api` fails with an `EndpointSourceError` when an endpoint needs more digits than its data source supports. Endpoints generated before the upgrade have no export and are not checked. A custom adapter may set `capabilities.decimal` to get the check. The Fabric parameters are not verified against a real Fabric yet.

## @lakeql/api@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/api@2.0.0

### More client errors reach the caller with the right status

Errors the caller can fix now reach the client as `BAD_USER_INPUT` with status 400 and their message, instead of a masked 500: Trino write values that do not match their field, rows longer than `maxStatementLength`, missing or invalid partition fields, and queries that select no field inside `nodes`. `handleErrorResponse` passes a `GraphQLError` through unchanged.

### Access denials and failing token resolvers

A Trino `PERMISSION_DENIED` error is now category `auth`, so the client gets `Permission denied` with status 403 instead of `Query failed` with 400. A token or identity resolver that throws leaves the request unauthenticated: protected fields answer 401, and the exact error is logged at `warn`.

### Invalid input reaches clients as BAD_USER_INPUT

Failed argument validations and `DataSourceValidationError`s, such as a `perPage` above the limit, were masked as `Unexpected error.` with status 500. They now reach the client as a `BadUserInputError` with code `BAD_USER_INPUT`, status 400 and their message. A `DataSourceValidationError` also sends its `field` in `extensions.field`. The error log entry is a warning with category `validation`.

### Adapter mismatch is a server error

The read-time adapter mismatch check in the SQL read strategy now throws a plain `Error` instead of a `DataSourceValidationError`, so clients see a masked server error instead of the internal adapter names.

### Fabric OBO exchange failures get the right status

The resolver from `lakeql-cli add fabric-obo` now maps a failed On-Behalf-Of token exchange by its OAuth2 error code. An expired, invalid or revoked user token (`invalid_grant`) answers 401 `UNAUTHENTICATED`, missing consent answers 403, and any other failure stays a masked 500. Before, every failed exchange was a masked 500. Projects that already ran `add fabric-obo` keep their old resolver.

### AuthorizationError detail

`AuthorizationError` takes an optional `detail` with the underlying failure. The error-logging plugin logs it instead of the AuthorizationError, and it is never sent to the client.

### The API Checks Endpoint Data Sources at Startup

Before the server accepts requests, it checks the generated `config.ts` of every endpoint. The endpoint's data source must be configured in `lakeql.config.ts` and use the adapter the endpoint was generated for. Otherwise startup fails with an `EndpointSourceError` that lists every mismatching endpoint. Before, such an endpoint started fine and failed on every query.

### `pull` Records the Data Source in `endpoint.ts`

A pulled `endpoint.ts` now contains the `dataSource` it was pulled from. Recreating the endpoint with `create-endpoint --from-file` keeps the right data source without editing the file.

### `init` Writes `lakeql.config.ts` or `lakeql.config.mjs`

`init` offers `lakeql.config.ts` (recommended) and `lakeql.config.mjs`. It no longer offers `lakeql.config.json`, which the config loader never accepted. `init` detects an existing config with any supported extension and warns about a leftover `lakeql.config.json`. When you confirm the overwrite, a config with another extension is removed, so only one config remains. `@lakeql/config` exports `SUPPORTED_CONFIG_EXTENSIONS`, the extensions the loader accepts.

### Mock auth signs in as a human user

The development mock token resolvers in `@lakeql/api` and in apps scaffolded with `create-lakeql-app --auth mock` now return Entra ID-style user claims (`idtyp: "user"`, `preferred_username`). The default identity resolver therefore treats the mock user as a human named `testuser` (or the `x-username` header value) instead of a service principal named `unknown`. Reads without permission rules work again in a fresh mock app, and permission rules named after the mock user match. Existing scaffolded apps can add the two claims to `src/auth.ts`.

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Runtime fixes

`graphqlPath` is now honored by the GraphQL server, so a custom path no longer answers 404. A synchronous throw in the `onError` hook is swallowed like a rejected promise. Streaming a Trino result checks the abort signal before every row. `create-lakeql-app --dry-run` writes nothing.

### The App Image Runs From `dist` Alone

The scaffolded app now bundles `lakeql.config.ts` into `dist/lakeql.config.mjs`, next to `dist/src`, and starts `dist/src/index.mjs`. The template Dockerfile copies only `dist`, `node_modules` and `package.json`, and the container starts. Before, the image had no config and the server failed at startup.

`createLakeQLApp` accepts a `configDir` option, the directory `loadConfig()` searches for the config. The scaffolded entry file sets it one level above itself, so the same code finds the config in development and in a build, from any working directory.

`loadConfig()` reports a missing config as `No config file found`, instead of an unsupported `.config` extension.

### Typed Permission Rules

`createPermission` can be typed against the generated endpoints. Call it with the type of `allConfigs` from `config-registry.ts` and no arguments. It returns a builder whose data source, catalog, schema and tables are limited to your endpoints, so the editor completes them and an unknown name is a type error. `"*"` stays allowed for schemas and tables. While the registry is empty, the builder accepts any string.

```ts
import { createPermission } from "@lakeql/api/helpers"

import type { allConfigs } from "./config-registry"

const permission = createPermission<typeof allConfigs>()

permission("warehouse", (rule) => [
  rule({ schema: "sales", tables: ["orders"] }),
])
```

Import the registry with `import type` only, so config loading does not depend on it. The direct form `createPermission("warehouse", (rule) => [...])` is unchanged. The comment in the scaffolded `src/permissions.ts` shows the typed form.

### Request IDs for every GraphQL request

Every response now carries an `x-request-id` header, and every error has the same ID in `extensions.requestId`. Server log entries and the `onError` hook include it as `requestId`. A caller's own `x-request-id` is logged as `clientRequestId` but never used as the ID. With CORS enabled, the header is exposed to browser code.

### Data-source errors reach clients with a fixed message

Errors from `handleErrorResponse` were masked as `Unexpected error.` with the default `maskedErrors` setting. They now reach the client as a `DataSourceGraphQLError` with a fixed message, code and HTTP status per category, for example `Query failed` with `QUERY_ERROR` and 400. Engine messages, `dataSource` and `adapter` are no longer sent to the client.

### Unauthenticated Requests Get 401

A field whose auth scopes deny a request now throws an `AuthorizationError`. Without an authenticated user, for example with a missing or malformed `Authorization` header, the response is HTTP 401 with the code `UNAUTHENTICATED`, the message `Not authenticated` and a `WWW-Authenticate: Bearer` header. Before, it was 403 `PERMISSION_DENIED`, like a missing permission. An authenticated user without a matching rule still gets 403 `PERMISSION_DENIED`. A custom field with a single scope such as `authScopes: { authorized: true }` gets the same errors instead of a masked `Unexpected error.`.

### Denied Fields Are Logged With Their Target

The error-logging plugin logs a denied field at `warn` instead of `error`, with category `auth`, the `reason`, the failed `scope` and the `dataSource`, `catalog`, `schema` and `tableName` it checked. The client still sees only the message and the code. The `onError` hook receives the error as `authorizationError`. Log metadata no longer carries keys without a value.

`throwFirstError` accepts the request context as an optional second argument.

### AUTH_MOCK Is True Only For The Value "true"

`AUTH_MOCK` was parsed with `coerce.boolean()`, so `AUTH_MOCK=false` (and `0`, `no`, `off`) turned mock auth on. Now only the value `true` (trimmed, any case) enables it. Every other value, and an unset variable, means off, with no startup error. Apps created with `create-app` get the same schema. The mock token resolvers (in `@lakeql/api` and in generated apps) also compare the flag explicitly, so the raw string `false` cannot enable mock auth when `CI` makes `createEnv` skip validation at runtime.

### API_PORT Is Validated Strictly

`API_PORT` must be a plain decimal integer from 1 to 65535. Values such as an empty string, `0`, `-1`, `70000`, `1.5`, `0x10`, `1e3` or `" 8080 "` now fail at startup instead of being coerced.

### Names Are Looked Up as Own Keys

A name such as `constructor`, `toString` or `__proto__` is no longer found as an inherited member. `lakeql-cli add constructor` now reports an unknown feature, and `create-endpoint` reports an unconfigured data source. `create-lakeql-app --ds-names` accepts these names, and the scaffold keeps a `__proto__` key as an own key in the plan, in dependencies and in the generated config.

### API Lookups Use Own Keys

An unknown data-source error category falls back to the generic "Unexpected error" response, and a data source without its own entry uses the global impersonation resolver.

### Generated mutations type-check again

The GraphQL context now always provides `getWriteStrategy`, like `getReadStrategy`. Before, it was typed as optional, so every `mutation-schema.ts` that `create-endpoint` generates failed `tsc` with `'context.getWriteStrategy' is possibly 'undefined'`. Without a runtime, calling it throws an error that names the data source, instead of the field being `undefined`.

### Failed partitioned uploads are rolled back, failed cleanups are reported

When an upload fails in the middle of a partitioned write, the files that call already uploaded are removed and a warning is logged, so a retry does not write a partition twice.

When the delete of the old files fails after the table was recreated, it is retried once. If it fails again, the write throws a `WritePipelineError` with phase `cleanup` and `committed: true`, and an error log lists the leftover files. Until the next successful write, `latest` serves the old and the new rows.

The API answers this case with status 500, code `WRITE_CLEANUP_FAILED` and the message "Data written, old files could not be removed. Do not resend."

### Permission Names Match Case-Insensitively

A permission entry's `name` is now compared case-insensitively with the resolved user name, for reads and writes. Before, `"marcusexample"` did not match a token whose `onpremsamaccountname` is `MarcusExample`. The entry was skipped, and a human user got the default and could read tables the rules were meant to restrict. When two entries differ only in case, the first one applies.

### Permission Rule Matching Fails Closed

An empty-string `catalog` in a permission rule no longer matches every catalog. It is a named catalog like any other, so it only matches a target with that exact (empty) catalog. `catalog: "*"` and a data source of `"*"` match everything. In `tables`, `"*"` now matches all tables at any position of the list, not only as the first entry.

### User Names Are Folded For ASCII Letters Only

Permission entries are matched to the signed-in user by comparing only the ASCII letters `A-Z` case-insensitively. Other characters must match exactly, so the Kelvin sign no longer selects the entry of `k`. `trinoUserImpersonation({ transform: "lower" })` follows the same rule: it lowercases `A-Z` and leaves all other characters unchanged.

### Upgrade to Hono 5

The API server now runs on Hono 5, which is ESM only and needs Node.js 22.12 or later. The GraphQL route, the health check and the `cors` option behave as before.

### Schema loading skips node_modules and retries after a failure

Schema discovery no longer imports `query-schema` or `mutation-schema` files under `node_modules`. A failed schema load is no longer cached, so a later `loadSchema` call retries. The `onError` hook now receives the request's `operationName` in its context.

### Fail closed on an unknown `idtyp` claim

The default Entra ID identity resolver now treats a token as a human only when `idtyp` is exactly `"user"`, or when `idtyp` is absent and the token has an `onpremsamaccountname` claim. Any other value (`"App"`, `"device"`, an array) counts as a service principal, so a token with an unexpected `idtyp` is denied unless a rule allows it. For a value other than `user` and `app`, the API logs a warning with the `idtyp` value and the request id, never the token.

## @lakeql/api@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/api@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/api@0.3.2

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/api

## 0.3.1

### Patch Changes

- Updated dependencies [eff63b4]
  - @lakeql/response-transformer@0.1.6
  - @lakeql/helpers@0.1.6

## 0.3.0

### Minor Changes

- fa9ebb4: Conditionally register `builder.mutationType({})` based on discovered schema files

  The GraphQL Mutation type is now only registered when at least one `mutation-schema.*` file is found in the schema directory. This prevents the Pothos error "Type Mutation must define one or more fields" when no mutations are configured, while automatically enabling mutations when mutation schema files exist. Users no longer need to manually call `builder.mutationType({})` in their generated code.

## 0.2.6

### Patch Changes

- bfcca1a: update dependencies
- Updated dependencies [bfcca1a]
  - @lakeql/helpers@0.1.5
  - @lakeql/logger@0.2.2
  - @lakeql/query-builder@0.1.5
  - @lakeql/response-transformer@0.1.5
  - @lakeql/trino-client@0.4.1

## 0.2.5

### Patch Changes

- Updated dependencies [dec54a0]
  - @lakeql/logger@0.2.1

## 0.2.4

### Patch Changes

- Updated dependencies [ef6209b]
  - @lakeql/logger@0.2.0

## 0.2.3

### Patch Changes

- b48beff: Improve JSDoc documentation for public interfaces

  - Added doc comments to `ApiServer` and `Context` interface members
  - Documented `SortInput`, `PagingInput` fields and `generateQuery` return value

- Updated dependencies [b48beff]
- Updated dependencies [b48beff]
- Updated dependencies [de184c3]
  - @lakeql/query-builder@0.1.4
  - @lakeql/helpers@0.1.4
  - @lakeql/logger@0.1.3
  - @lakeql/response-transformer@0.1.4
  - @lakeql/trino-client@0.4.0

## 0.2.2

### Patch Changes

- 3ba4ef2: update dependencies

## 0.2.1

### Patch Changes

- 5c3c967: update dependencies
- Updated dependencies [5c3c967]
  - @lakeql/response-transformer@0.1.3
  - @lakeql/query-builder@0.1.3
  - @lakeql/trino-client@0.3.1
  - @lakeql/helpers@0.1.3

## 0.2.0

### Minor Changes

- c30f3d9: Add mutation pipeline support across the LakeQL stack.
  - **schema-generator**: Extend endpoint definition schema with optional `mutation` config (load strategy + base path) and per-field `options` (required, validations)
  - **cli**: Generate working mutation resolvers that invoke the write pipeline, generate Zod validation schemas from field options, display mutation config in `create-endpoint` summary, set `mutation: false` for pulled endpoints
  - **api/trino-client/create-app**: Dependency updates to support the new write pipeline integration

### Patch Changes

- Updated dependencies [c30f3d9]
  - @lakeql/trino-client@0.3.0

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- Updated dependencies [450ba80]
- Updated dependencies [9c7ff16]
- Updated dependencies [2432512]
  - @lakeql/response-transformer@0.1.2
  - @lakeql/query-builder@0.1.2
  - @lakeql/trino-client@0.2.0
  - @lakeql/helpers@0.1.2
  - @lakeql/logger@0.1.2

## 0.1.1

### Patch Changes

- 974e04d: Add package README files
- Updated dependencies [974e04d]
  - @lakeql/helpers@0.1.1
  - @lakeql/logger@0.1.1
  - @lakeql/query-builder@0.1.1
  - @lakeql/response-transformer@0.1.1
  - @lakeql/trino-client@0.1.1

## 0.1.0

### Minor Changes

- 12dd6ae: initial release

### Patch Changes

- Updated dependencies [12dd6ae]
  - @lakeql/helpers@0.1.0
  - @lakeql/logger@0.1.0
  - @lakeql/query-builder@0.1.0
  - @lakeql/response-transformer@0.1.0
  - @lakeql/trino-client@0.1.0
