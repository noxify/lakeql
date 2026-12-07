import type { PermissionRule } from "@lakeql/config"
import { DataSourceError, DataSourceValidationError } from "@lakeql/datasource"
import type { AuthFailure } from "@pothos/plugin-scope-auth"
import { GraphQLError } from "graphql"

import { authorizationErrorFor } from "./authorization-error"
import { BadUserInputError } from "./bad-user-input-error"
import { DataSourceGraphQLError } from "./data-source-graphql-error"

export type { PermissionFields } from "./types"

/**
 * Whether the error is the storage write pipeline's `cleanup` failure: the
 * write is committed and only the delete of old files failed. Matched by shape
 * because the api does not depend on `@lakeql/storage`.
 */
const isCommittedCleanupFailure = (error: unknown): boolean =>
  error instanceof Error &&
  error.name === "WritePipelineError" &&
  "phase" in error &&
  error.phase === "cleanup" &&
  "committed" in error &&
  error.committed === true
/**
 * Translates an error caught in a resolver into a `GraphQLError`.
 *
 * A `DataSourceError` becomes a {@link DataSourceGraphQLError}: the client
 * gets a fixed message, code and HTTP status for its category, never the
 * engine message. A `GraphQLError` is re-thrown unchanged. A
 * `DataSourceValidationError` (invalid paging, for
 * example) becomes a 400 {@link BadUserInputError} with its message, because
 * the caller can fix it. A committed write whose old-file cleanup failed
 * (`WritePipelineError`, phase `cleanup`) becomes a 500 `WRITE_CLEANUP_FAILED`
 * error that tells the caller not to resend. Any other error is re-thrown as a 500 `UNKNOWN`
 * `GraphQLError` that keeps it as `cause`, so masked errors (the
 * default) show the client only "Unexpected error.".
 *
 * @param error - The error to handle.
 * @throws {DataSourceGraphQLError} For a `DataSourceError`.
 * @throws {BadUserInputError} For a `DataSourceValidationError`.
 * @throws {GraphQLError} For any other error.
 */
export const handleErrorResponse = (error: unknown): never => {
  // A GraphQLError already carries its client message, code and status, e.g.
  // a BadUserInputError or one from the query builder. Keep it unchanged.
  if (error instanceof GraphQLError) {
    throw error
  }
  if (error instanceof DataSourceError) {
    throw new DataSourceGraphQLError(error)
  }
  if (error instanceof DataSourceValidationError) {
    throw new BadUserInputError(error.message, {
      field: error.field,
      validationError: error,
    })
  }

  if (isCommittedCleanupFailure(error)) {
    // No cause or originalError, so the masked-errors setting passes it through.
    throw new GraphQLError(
      "Data written, old files could not be removed. Do not resend.",
      {
        extensions: {
          code: "WRITE_CLEANUP_FAILED",
          http: { status: 500 },
        },
      }
    )
  }
  // Non-DataSourceError: wrap as a generic internal error
  const message = error instanceof Error ? error.message : "Unknown exception"
  throw new GraphQLError(message, {
    cause: error instanceof Error ? error : undefined,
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
