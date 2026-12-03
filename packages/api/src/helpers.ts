import type { PermissionRule } from "@lakeql/config"
import type { DataSourceErrorCategory } from "@lakeql/datasource"
import { DataSourceError } from "@lakeql/datasource"
import type { AuthFailure } from "@pothos/plugin-scope-auth"
import { GraphQLError } from "graphql"

import { authorizationErrorFor } from "./authorization-error"

export type { PermissionFields } from "./types"

/**
 * Maps a {@link DataSourceErrorCategory} to an HTTP status code.
 */
const categoryToStatus: Record<DataSourceErrorCategory, number> = {
  auth: 403,
  cancelled: 499,
  network: 502,
  query: 400,
  timeout: 504,
  unsupported: 400,
}

/**
 * Maps a {@link DataSourceErrorCategory} to a GraphQL error extension code.
 */
const categoryToCode: Record<DataSourceErrorCategory, string> = {
  auth: "PERMISSION_DENIED",
  cancelled: "CANCELLED",
  network: "NETWORK_ERROR",
  query: "QUERY_ERROR",
  timeout: "TIMEOUT",
  unsupported: "UNSUPPORTED_OPERATION",
}

/**
 * Translates a `DataSourceError` into a `GraphQLError`.
 *
 * If the error is not a `DataSourceError`, it is re-thrown as a
 * generic 500 `GraphQLError`.
 *
 * @param error - The error to handle.
 * @throws {GraphQLError} Always throws.
 */
export const handleErrorResponse = (error: unknown): never => {
  if (error instanceof DataSourceError) {
    const status = categoryToStatus[error.category] ?? 500
    const code = categoryToCode[error.category] ?? "UNKNOWN"

    throw new GraphQLError(error.message, {
      // Preserve the DataSourceError as originalError so downstream consumers
      // (e.g. the error-logging plugin) can read its category/dataSource/adapter.
      originalError: error,
      extensions: {
        code,
        dataSource: error.dataSource,
        adapter: error.adapter,
        http: { status },
      },
    })
  }

  // Non-DataSourceError: wrap as a generic internal error
  const message = error instanceof Error ? error.message : "Unknown exception"
  throw new GraphQLError(message, {
    originalError: error instanceof Error ? error : undefined,
    extensions: {
      code: "UNKNOWN",
      http: { status: 500 },
    },
  })
}

/**
 * Throws the error for a field that its auth scopes denied.
 *
 * An error a scope function threw is re-thrown unchanged. Otherwise it throws
 * an {@link AuthorizationError}: 401 `UNAUTHENTICATED` without a current user,
 * 403 `PERMISSION_DENIED` for an authenticated user whose permission check
 * failed.
 *
 * @param failure - The failure Pothos reports for the denied field.
 * @param context - The request context. Without it, a failed `authorized`
 *   scope counts as unauthenticated.
 * @throws {AuthorizationError} For every denied field without its own error.
 */
export const throwFirstError = (
  failure: AuthFailure,
  context?: { currentUser?: unknown }
): never => {
  // Check if the failure has an error attached to it and re-throw it
  if ("error" in failure && failure.error) {
    throw failure.error
  }

  throw authorizationErrorFor(failure, context)
}

/** Identity helper — returns the permission rule as-is. */
const ruleIdentity = (r: PermissionRule): PermissionRule => r

/** A permission entry: the rules that apply to one data source. */
export interface PermissionEntry {
  /** Runtime name of the data source. */
  dataSource: string
  /** Rules that grant access within that data source. */
  rules: PermissionRule[]
}

/**
 * The part of a generated endpoint config that typed permissions read. Every
 * entry of `allConfigs` in the generated `config-registry.ts` has this shape.
 */
export interface PermissionRegistryEntry {
  readonly dataSource: string
  readonly catalog: string
  readonly schema: string
  readonly tableName: string
}

/** Matches every schema or every table of a rule. */
type Wildcard = "*"

/**
 * The rules allowed for the registry entries of one data source.
 *
 * A rule names one of the source's schemas, optionally with its catalog, and
 * only that schema's tables. `schema: "*"` matches every schema and allows any
 * of the source's tables. `"*"` is always allowed in `tables`.
 *
 * @template TEntries - The registry entries of one data source.
 * @template TAll - The same entries, kept undistributed to look up tables.
 */
export type TypedPermissionRule<
  TEntries extends PermissionRegistryEntry,
  TAll extends PermissionRegistryEntry = TEntries,
> =
  | (TEntries extends PermissionRegistryEntry
      ? {
          catalog?: TEntries["catalog"]
          schema: TEntries["schema"]
          tables: (
            | Extract<
                TAll,
                { catalog: TEntries["catalog"]; schema: TEntries["schema"] }
              >["tableName"]
            | Wildcard
          )[]
        }
      : never)
  | {
      catalog?: TAll["catalog"]
      schema: Wildcard
      tables: (TAll["tableName"] | Wildcard)[]
    }

/**
 * Builds a {@link PermissionEntry} for one data source.
 *
 * @param dataSource - Runtime name of the data source.
 * @param rulesFn - Callback that receives a `rule` helper and returns the rules.
 * @returns The permission entry.
 */
export type PermissionBuilder = (
  dataSource: string,
  rulesFn: (rule: (r: PermissionRule) => PermissionRule) => PermissionRule[]
) => PermissionEntry

/**
 * A {@link PermissionBuilder} whose data source, catalogs, schemas and tables
 * are limited to the generated endpoints.
 *
 * @template TRegistry - The type of `allConfigs` from `config-registry.ts`.
 */
export type TypedPermissionBuilder<
  TRegistry extends readonly PermissionRegistryEntry[],
> = <TDataSource extends TRegistry[number]["dataSource"]>(
  dataSource: TDataSource,
  rulesFn: (
    rule: (
      r: TypedPermissionRule<
        Extract<TRegistry[number], { dataSource: TDataSource }>
      >
    ) => PermissionRule
  ) => PermissionRule[]
) => PermissionEntry

/**
 * The builder for a registry type. An empty registry, before the first `pull`
 * or `create-endpoint`, has no names to offer, so it falls back to strings.
 *
 * @template TRegistry - The type of `allConfigs` from `config-registry.ts`.
 */
export type PermissionBuilderFor<
  TRegistry extends readonly PermissionRegistryEntry[],
> = [TRegistry[number]] extends [never]
  ? PermissionBuilder
  : TypedPermissionBuilder<TRegistry>

/** The untyped builder; the typed one only narrows its parameter types. */
const buildPermission: PermissionBuilder = (dataSource, rulesFn) => ({
  dataSource,
  rules: rulesFn(ruleIdentity),
})

/**
 * Builds a permission entry for a single data source.
 *
 * @example
 * ```ts
 * const perm = createPermission("warehouse", (rule) => [
 *   rule({ schema: "sales", tables: ["orders", "customers"] }),
 *   rule({ catalog: "hive", schema: "finance", tables: ["*"] }),
 * ])
 * // → { dataSource: "warehouse", rules: [...] }
 * ```
 *
 * @param dataSource - Runtime name of the data source.
 * @param rulesFn - Builder callback receiving a `rule` helper that creates `PermissionRule` entries.
 * @returns A permission entry with `dataSource` and `rules`.
 */
export function createPermission(
  dataSource: string,
  rulesFn: (rule: (r: PermissionRule) => PermissionRule) => PermissionRule[]
): PermissionEntry
/**
 * Returns a permission builder typed against the generated endpoints, so the
 * editor completes data sources, catalogs, schemas and tables.
 *
 * Pass the registry as a type only. A type-only import has no runtime cost and
 * keeps `lakeql.config.ts` loadable while `config-registry.ts` is missing or
 * stale, for example before the first `pull`.
 *
 * @example
 * ```ts
 * import type { allConfigs } from "./config-registry"
 *
 * const permission = createPermission<typeof allConfigs>()
 *
 * permission("warehouse", (rule) => [
 *   rule({ schema: "sales", tables: ["orders", "customers"] }),
 *   rule({ schema: "*", tables: ["*"] }),
 * ])
 * ```
 *
 * @template TRegistry - The type of `allConfigs` from `config-registry.ts`.
 * @returns A builder that takes a data source and a rules callback. While the
 *   registry is empty, it accepts plain strings.
 */
export function createPermission<
  TRegistry extends readonly PermissionRegistryEntry[],
>(): PermissionBuilderFor<TRegistry>
export function createPermission(
  dataSource?: string,
  rulesFn?: (rule: (r: PermissionRule) => PermissionRule) => PermissionRule[]
): PermissionEntry | PermissionBuilder {
  if (dataSource === undefined || rulesFn === undefined) {
    return buildPermission
  }
  return buildPermission(dataSource, rulesFn)
}
