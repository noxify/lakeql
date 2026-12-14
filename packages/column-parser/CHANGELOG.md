## @lakeql/column-parser@3.0.0-canary.0 (canary)

### Start the V3 canary line

This release starts the V3 line on the `canary` channel. V3 is not backward compatible with V2: breaking changes land here first, and a migration guide accompanies the stable release. Install a canary build with the `canary` dist-tag, for example `npm i @lakeql/datasource@canary`.

## @lakeql/column-parser@2.0.0

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

### Column types are parsed by bracket depth

`parseColumns` no longer uses `json-column-parser`. Multi-word and multi-parameter types such as `timestamp(3) with time zone` and `decimal(10, 2)` are kept whole, also inside `array(...)` and `row(...)`. Row field names may be quoted, non-ASCII or start with a digit. A type the parser cannot read keeps its source text and is listed by the new `parseColumnsWithIssues`.

`pull` and `bulk-pull` print a warning naming the table and column for a type that cannot be read, and generate that field as String.

A re-pull of a table with `timestamp with time zone` columns changes those fields from String to DateTime in the generated definition. Columns with `decimal(p, s)` or `timestamp with time zone` inside an array or row, and rows with such fields or with quoted or non-ASCII field names, are now generated as Array or Object with the right item types instead of String or a broken array.

### Report repeated row field names as unreadable

A `row(...)` type that repeats a field name, such as `row(a varchar, a integer)`, is now reported as unreadable and kept as its source text. Before, the first field was dropped silently and the column parsed as a struct with one field.

## @lakeql/column-parser@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/column-parser@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/column-parser@0.1.6

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/column-parser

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

## 0.1.1

### Patch Changes

- 974e04d: Add package README files

## 0.1.0

### Minor Changes

- 12dd6ae: initial release
