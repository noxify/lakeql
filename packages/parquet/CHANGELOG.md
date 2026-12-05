## @lakeql/parquet@2.0.0

### Released with LakeQL 2.0

This package has no changes of its own. It is released as 2.0.0 so all `@lakeql/*` packages share one version. See the changelog of `@lakeql/cli` for the 2.0 changes and the upgrade steps.

### Columns and Sources Named `__proto__` Are Kept

A column, data source or model named `__proto__` is now stored as an own key. Before, it was dropped and replaced the prototype of the result. This affects Trino row zipping, `parseColumns`, the CTE response normalizer, `defineConfig`, `generateJsonSchema`, `generateModel` and the auto-fill columns of the write pipeline.

### Prototype Names Are Not Read as Values

The Parquet writer reads only own properties of a record, so an absent column named `toString` or `constructor` is written as `null` instead of failing. The custom partition path in `@lakeql/storage` reports such a missing column as `missing` instead of building a path from the inherited function.

## @lakeql/parquet@1.0.1

### Package metadata and publishing

Add READMEs for the packages that shipped without one, refine npm keywords (and drop the Trino-specific keyword from adapter-neutral packages), and re-publish every package through npm trusted publishing (OIDC) to validate the configuration. No runtime or API changes.

## @lakeql/parquet@1.0.0

### LakeQL 1.0 — first stable release on the adapter-based architecture

The 1.0 line is a ground-up restructure of the 0.x packages around a single adapter-based architecture: a neutral data-source/adapter contract, config + runtime composition, the Trino (read + write) and Fabric (read-only) adapters, the CLI (endpoint generation and `create-app`), and the GraphQL API layer.

This is a breaking release with no in-place upgrade path from the 0.x line — re-scaffold projects with `create-app` and re-author configuration against the 1.0 APIs rather than upgrading existing code.

## @lakeql/parquet@0.2.5

### Migrate release tooling from Changesets to Tegami

Replaced Changesets with Tegami for versioning and publishing.

### Update dependencies

Updated all dependencies to their latest versions.

# @lakeql/parquet

## 0.2.4

### Patch Changes

- bfcca1a: update dependencies

## 0.2.3

### Patch Changes

- b48beff: Bump tsdown devDependency from 0.22.2 to 0.22.3

## 0.2.2

### Patch Changes

- 5c3c967: update dependencies

## 0.2.1

### Patch Changes

- d904088: Add package README with description, installation instructions, and documentation link.

## 0.2.0

### Minor Changes

- c30f3d9: Add `@lakeql/parquet` package for JSON Schema to Parquet conversion and writing.
  - `jsonSchemaToParquetSchema` — converts JSON Schema definitions to hyparquet-compatible `SchemaElement[]` with full type mapping (string, integer, number, boolean, date-time, nested objects, arrays)
  - `recordsToColumnar` — transforms row-oriented records into columnar format with type conversions (DateTime→Date, Integer→BigInt)
  - `writeParquet` — orchestrates schema conversion, columnar transformation, and binary serialization via hyparquet-writer
