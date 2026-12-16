## @lakeql/config@3.0.0-canary.1 (canary)

### Adapters parse their own column types

`TypeMapper.toPrimitiveType` is replaced by `TypeMapper.parseColumnType`. It returns a `ParsedColumnType` tree (`primitive`, `array`, `row`, `map` or `unreadable`). Custom `DataSource` implementations and code that calls `trinoTypeMapper` or `fabricTypeMapper` must switch to `parseColumnType`. `createTypeMapper` accepts an optional `parse` function and reads a type as one flat leaf without it.

### Nested ClickHouse and Trino types in `lakeql pull`

The CLI no longer reads engine syntax. ClickHouse `Nullable`, `LowCardinality`, `Array`, named `Tuple`, `Map`, `Enum`, `DateTime64` and `Decimal` types and Trino `map(K, V)` are now pulled with their structure. Types the adapter cannot read become `String` fields with a warning.

### Map fields

Map columns become read-only fields. Choose their GraphQL form with `--map-format entries|object`, `codegen.mapFormat` or `codegenDefaults.mapFormat` of an adapter. The default is `entries`, and the ClickHouse adapter defaults to `object`. The GraphQL schema has a new `JSONObject` scalar for the `object` form.

## @lakeql/config@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/config@2.0.0

### The API Checks Endpoint Data Sources at Startup

Before the server accepts requests, it checks the generated `config.ts` of every endpoint. The endpoint's data source must be configured in `lakeql.config.ts` and use the adapter the endpoint was generated for. Otherwise startup fails with an `EndpointSourceError` that lists every mismatching endpoint. Before, such an endpoint started fine and failed on every query.

### `pull` Records the Data Source in `endpoint.ts`

A pulled `endpoint.ts` now contains the `dataSource` it was pulled from. Recreating the endpoint with `create-endpoint --from-file` keeps the right data source without editing the file.

### `init` Writes `lakeql.config.ts` or `lakeql.config.mjs`

`init` offers `lakeql.config.ts` (recommended) and `lakeql.config.mjs`. It no longer offers `lakeql.config.json`, which the config loader never accepted. `init` detects an existing config with any supported extension and warns about a leftover `lakeql.config.json`. When you confirm the overwrite, a config with another extension is removed, so only one config remains. `@lakeql/config` exports `SUPPORTED_CONFIG_EXTENSIONS`, the extensions the loader accepts.

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Runtime fixes

`graphqlPath` is now honored by the GraphQL server, so a custom path no longer answers 404. A synchronous throw in the `onError` hook is swallowed like a rejected promise. Streaming a Trino result checks the abort signal before every row. `create-lakeql-app --dry-run` writes nothing.

### The App Image Runs From `dist` Alone

The scaffolded app now bundles `lakeql.config.ts` into `dist/lakeql.config.mjs`, next to `dist/src`, and starts `dist/src/index.mjs`. The template Dockerfile copies only `dist`, `node_modules` and `package.json`, and the container starts. Before, the image had no config and the server failed at startup.

`createLakeQLApp` accepts a `configDir` option, the directory `loadConfig()` searches for the config. The scaffolded entry file sets it one level above itself, so the same code finds the config in development and in a build, from any working directory.

`loadConfig()` reports a missing config as `No config file found`, instead of an unsupported `.config` extension.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Clearer errors for opaque and circular data source config

A circular `connection`, `registrationOptions` or `overrides` value now throws a `DataSourceConfigError` that names the path of the revisit, instead of overflowing the stack. Opaque-value errors now name the kind of value found (`undefined`, a function, `NaN`, a class instance). For `undefined` the message suggests omitting the key instead of setting it to undefined.

### Validate hand-written entries in `loadConfig`

`loadConfig` now checks data-source entries like `defineConfig` does. A `null` or non-object data source throws a `DataSourceConfigError` instead of a raw `TypeError`. A string or non-positive per-source `defaultPerPage` or `maxRecordsPerPage`, and a pre-resolved `paging` object that breaks `defaultPerPage <= maxRecordsPerPage`, throw a `DataSourceConfigError`. Invalid global `paging` also throws when there are no data sources. Config files that loaded before can now fail.

### Report every close error from `runtime.close()`

`runtime.close()` still throws `One or more data sources failed to close` after it tried every data source. Its `cause` is now an `AggregateError` with every close error, in data-source order, instead of only the first error.

### Latest reload call wins in RuntimeLifecycleManager

When `reload()` calls overlap, only the most recent call can become the active runtime. An older call that finishes later closes its own runtime and rejects with the new `RuntimeReloadSupersededError`, instead of replacing the newer runtime. If the newest call fails, the previously active runtime stays active.

## @lakeql/config@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/config@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
