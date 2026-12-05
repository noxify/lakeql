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

## @lakeql/scaffold@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/scaffold@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.
