## @lakeql/create-app@3.0.0-canary.1 (canary)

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

## @lakeql/create-app@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/create-app@2.0.0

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

### Mock auth signs in as a human user

The development mock token resolvers in `@lakeql/api` and in apps scaffolded with `create-lakeql-app --auth mock` now return Entra ID-style user claims (`idtyp: "user"`, `preferred_username`). The default identity resolver therefore treats the mock user as a human named `testuser` (or the `x-username` header value) instead of a service principal named `unknown`. Reads without permission rules work again in a fresh mock app, and permission rules named after the mock user match. Existing scaffolded apps can add the two claims to `src/auth.ts`.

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

### Trino Impersonation Hint in the Generated Config

A scaffolded Trino data source now carries a commented-out `impersonationResolver` right after its connection. Without it, every query runs as `TRINO_USERNAME`. The hint shows the import and the `trinoUserImpersonation({ nameField: "onpremsamaccountname", transform: "lower" })` call for Entra ID tokens, and links to the docs. The starter `lakeql.config.ts` comment shows the same option.

`@lakeql/scaffold` exports `comment(lines)`: a `TsValue` that `serializeTs` prints as `//` lines in place of an object property or array item.

### AUTH_MOCK Is True Only For The Value "true"

`AUTH_MOCK` was parsed with `coerce.boolean()`, so `AUTH_MOCK=false` (and `0`, `no`, `off`) turned mock auth on. Now only the value `true` (trimmed, any case) enables it. Every other value, and an unset variable, means off, with no startup error. Apps created with `create-app` get the same schema. The mock token resolvers (in `@lakeql/api` and in generated apps) also compare the flag explicitly, so the raw string `false` cannot enable mock auth when `CI` makes `createEnv` skip validation at runtime.

### API_PORT Is Validated Strictly

`API_PORT` must be a plain decimal integer from 1 to 65535. Values such as an empty string, `0`, `-1`, `70000`, `1.5`, `0x10`, `1e3` or `" 8080 "` now fail at startup instead of being coerced.

### Names Are Looked Up as Own Keys

A name such as `constructor`, `toString` or `__proto__` is no longer found as an inherited member. `lakeql-cli add constructor` now reports an unknown feature, and `create-endpoint` reports an unconfigured data source. `create-lakeql-app --ds-names` accepts these names, and the scaffold keeps a `__proto__` key as an own key in the plan, in dependencies and in the generated config.

### API Lookups Use Own Keys

An unknown data-source error category falls back to the generic "Unexpected error" response, and a data source without its own entry uses the global impersonation resolver.

### Stricter create-app input

`--ds-names` entries must match `^[a-z][a-z0-9_]*$`, the rule the prompt already used. `--adapters` rejects a repeated adapter, and duplicate data source names end in a cancel message instead of a stack trace. `--local ""` is rejected. A project name must not start with `_` or `-`, be `node_modules` or exceed 214 characters.

### Warn when no version is pinned

When the npm registry lookup for a dependency fails, or its reply has no `version`, the dependency stays at `*` and create-app now prints a warning that it is not pinned. Before, a reply without `version` wrote `^undefined`.

## @lakeql/create-app@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/create-app@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/create-app@0.2.7

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/create-app

## 0.2.6

### Patch Changes

- bfcca1a: update dependencies

## 0.2.5

### Patch Changes

- 814d864: Update the create-app template prompt to use `my-lakeql-project` as the default placeholder for the project name.

## 0.2.4

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3

## 0.2.3

### Patch Changes

- 5c3c967: update dependencies

## 0.2.2

### Patch Changes

- abadd24: Fix `workspace:*` dependencies not being resolved to registry versions. Replace `read-pkg` with direct JSON file reading to avoid normalization stripping non-semver ranges. Generate `pnpm-workspace.yaml` during scaffolding to allow esbuild build scripts. Add `@lakeql/adapters` to template. Add project README.

## 0.2.1

### Patch Changes

- d904088: Fix `workspace:*` dependencies not being resolved to registry versions in scaffolded projects. Replaced `read-pkg` (which stripped non-semver ranges via normalization) with direct JSON file reading. Also added `@lakeql/adapters` to the template for mutation support.

## 0.2.0

### Minor Changes

- c30f3d9: Add mutation pipeline support across the LakeQL stack.
  - **schema-generator**: Extend endpoint definition schema with optional `mutation` config (load strategy + base path) and per-field `options` (required, validations)
  - **cli**: Generate working mutation resolvers that invoke the write pipeline, generate Zod validation schemas from field options, display mutation config in `create-endpoint` summary, set `mutation: false` for pulled endpoints
  - **api/trino-client/create-app**: Dependency updates to support the new write pipeline integration

## 0.1.2

### Patch Changes

- 450ba80: Add package description and keywords to package.json for npm discoverability
- d21df9c: fixed create command execution

## 0.1.1

### Patch Changes

- 974e04d: Add package README files

## 0.1.0

### Minor Changes

- 12dd6ae: initial release
