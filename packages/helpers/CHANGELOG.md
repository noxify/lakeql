## @lakeql/helpers@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/helpers@2.0.0

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### A page past the end links back to the last page

`calculatePageInfo` returned `page - 1` as `previousPage` for any page after the first, so page 7 of 3 pointed at page 6, a page with no rows. `previousPage` is now clamped to `maxPages`, and it is `null` with `hasPrevious: false` when there is no page at all. Pages inside the range are unchanged.

### Field names from non-Latin and accented columns

`sanitizeFieldName` normalizes names to NFC, transliterates them with the `transliteration` package and cuts the result to 128 characters. German umlauts and `ß` keep their current result (`ä` becomes `ae`). Other Latin diacritics are dropped (`café` becomes `cafe`), other scripts are romanized (`Привет` becomes `Privet`), and a character without a mapping becomes `_`. Colliding names still end in `PullNamingError`. Definitions that were pulled earlier keep their stored names.

### `@lakeql/helpers/special-characters` removed

The `special-characters` export of `@lakeql/helpers` is removed. Use `sanitizeFieldName` from `@lakeql/schema-generator/field-name`.

## @lakeql/helpers@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/helpers@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/helpers@0.1.7

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/helpers

## 0.1.6

### Patch Changes

- eff63b4: update dependencies

## 0.1.5

### Patch Changes

- bfcca1a: update dependencies

## 0.1.4

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3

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
