## @lakeql/scaffold@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/scaffold@2.0.0

### Fabric OBO exchange failures get the right status

The resolver from `lakeql-cli add fabric-obo` now maps a failed On-Behalf-Of token exchange by its OAuth2 error code. An expired, invalid or revoked user token (`invalid_grant`) answers 401 `UNAUTHENTICATED`, missing consent answers 403, and any other failure stays a masked 500. Before, every failed exchange was a masked 500. Projects that already ran `add fabric-obo` keep their old resolver.

### AuthorizationError detail

`AuthorizationError` takes an optional `detail` with the underlying failure. The error-logging plugin logs it instead of the AuthorizationError, and it is never sent to the client.

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Trino Impersonation Hint in the Generated Config

A scaffolded Trino data source now carries a commented-out `impersonationResolver` right after its connection. Without it, every query runs as `TRINO_USERNAME`. The hint shows the import and the `trinoUserImpersonation({ nameField: "onpremsamaccountname", transform: "lower" })` call for Entra ID tokens, and links to the docs. The starter `lakeql.config.ts` comment shows the same option.

`@lakeql/scaffold` exports `comment(lines)`: a `TsValue` that `serializeTs` prints as `//` lines in place of an object property or array item.

### Names Are Looked Up as Own Keys

A name such as `constructor`, `toString` or `__proto__` is no longer found as an inherited member. `lakeql-cli add constructor` now reports an unknown feature, and `create-endpoint` reports an unconfigured data source. `create-lakeql-app --ds-names` accepts these names, and the scaffold keeps a `__proto__` key as an own key in the plan, in dependencies and in the generated config.

### API Lookups Use Own Keys

An unknown data-source error category falls back to the generic "Unexpected error" response, and a data source without its own entry uses the global impersonation resolver.

### Safer user files and stable output order in scaffold

- `.env.example` no longer lists `API_PORT` or `API_LOGGER` twice when the plan defines them.
- `materializeFiles` creates missing parent directories.
- Re-running a feature recognizes env keys written as `export K=` or with quotes.
- Adding dependencies keeps the indentation and BOM of your `package.json`, and reports a malformed one (not an object, empty, non-object `dependencies`) as an invalid project.
- Generated output is sorted by code unit instead of the process locale, so files no longer differ between machines. Existing generated files change order once (`_` sorts after uppercase letters).

### Serialize data as data in generated config

`serializeTs` now treats only values made by `expr()` and `comment()` as code. Plain data with a `__type` key is printed as an object. A comment line with a line break is split so every part starts with `//`. `addAdapter` throws when `definitionExport` is not a JavaScript identifier or `package` is empty or has a quote, backslash or control character, and the adapter import path is printed with `JSON.stringify`.

### Keep symlinked project files when applying a feature

Applying a feature to a symlinked file such as `.env.example` now writes to the link target and keeps the link, instead of replacing the link with a regular file.

### Reject file paths outside the project and conflicting adapter exports

`applyFeature` and `materializeFiles` now throw when a file path is absolute or resolves outside the project directory, before anything is written. `buildPlan` throws when two `addAdapter` operations use the same export name from different packages. In the generated `lakeql.config.ts`, the data source's adapter now wins over an `adapter` key inside its `config`. The `dry-run` mode and deep-merge array behavior are now documented.

### Data source guidance keeps the adapter of the feature

The `lakeql.config.ts` snippet that `applyFeature` prints for a data source now uses the adapter of the feature. An `adapter` key inside the data source `config` no longer overrides it, matching the generated config.

## @lakeql/scaffold@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/scaffold@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
