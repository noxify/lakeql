import type { JWTPayload, Permission } from "@lakeql/config"

import { asciiLowerCase } from "./ascii-case"
import { env } from "./env"
import type { Context, PermissionFields } from "./types"

/**
 * Default token resolver — mock auth for development.
 *
 * In production, callers should supply their own `TokenResolver`
 * through `ApiRuntimeConfig.tokenResolver`.
 */
// eslint-disable-next-line @typescript-eslint/require-await
export async function tokenResolver(
  req: Request
): Promise<JWTPayload | null | undefined> {
  const authHeader = req.headers.get("authorization")

  // Compare explicitly: with CI set, createEnv skips validation and hands over
  // the raw string, so only the trimmed, case-insensitive "true" may enable it.
  const mockEnabled = String(env.AUTH_MOCK).trim().toLowerCase() === "true"
  if (authHeader && mockEnabled && authHeader === env.AUTH_MOCK_TOKEN) {
    const userName = req.headers.get("x-username") ?? "###FALLBACK_MOCK_USER###"
    // Entra ID-shaped human claims, so the default identity resolver keeps the
    // user name and does not classify the mock user as a service principal.
    const user: JWTPayload = {
      idtyp: "user",
      preferred_username: userName,
      userName,
    }

    // eslint-disable-next-line no-console
    console.debug("Use Mock Auth with User:", user)

    return user
  }

  return null
}

/**
 * Tests whether any rule in `rules` matches the given permission target fields.
 *
 * Scope matching fails closed: a rule that names a `catalog` or a concrete
 * `schema` only matches a target that carries the same value. A target that
 * omits `catalog`/`schema` therefore does NOT match a rule scoped to one —
 * the rule's scope is never silently ignored.
 *
 * A rule matches when:
 * - `catalog` is omitted in the rule or `"*"` (matches any), or equal to the
 *   target catalog. An empty string is a named catalog, not an omitted one.
 * - `schema` is `"*"` (matches any), or equal to the target schema.
 * - `tables` contains `"*"` at any position (matches all tables), or the
 *   target table name.
 */
function matchesRules(
  rules: Permission["permissions"]["Query"][number]["rules"],
  fields: PermissionFields
): boolean {
  return rules.some((rule) => {
    // Catalog check: an omitted rule.catalog or "*" matches any; a named
    // catalog (including "") must equal the target's (so a target without a
    // catalog does not match).
    if (
      rule.catalog !== undefined &&
      rule.catalog !== "*" &&
      rule.catalog !== fields.catalog
    ) {
      return false
    }

    // Schema check: "*" matches any; a concrete schema must equal the target's
    // (so a target without a schema does not match a schema-scoped rule).
    if (rule.schema !== "*" && rule.schema !== fields.schema) {
      return false
    }

    // Table check: "*" anywhere in the list matches all tables.
    return rule.tables.includes("*") || rule.tables.includes(fields.tableName)
  })
}

/**
 * Finds the permission entry of the current user.
 *
 * The name comes from the resolved identity (for Entra ID tokens,
 * `onpremsamaccountname` or `preferred_username`, unchanged) and is compared
 * case-insensitively for ASCII letters only. Other characters must match
 * exactly, so a character that Unicode lowercasing would map onto an ASCII
 * letter (the Kelvin sign onto `k`) never selects another user's entry.
 * Account names and UPNs are case-insensitive, and the token's spelling
 * (`MarcusExample`) often differs from what is written in the rules or sent to
 * an engine (`marcusexample`). When two entries differ only in case, the first
 * one wins.
 *
 * @param context - The request context with identity and permissions.
 * @returns The matching entry, or `undefined` when no entry names the user.
 */
function findPermissionEntry(context: Context): Permission | undefined {
  const tokenUserName = context.currentUser?.userName
  const userName =
    context.identity?.userName ??
    (typeof tokenUserName === "string" ? tokenUserName : "")
  if (userName === "") {
    return undefined
  }
  const folded = asciiLowerCase(userName)
  return context.permissions.find((p) => asciiLowerCase(p.name) === folded)
}

/**
 * Checks whether the current user may read from a data source table.
 *
 * Authorization model:
 * - Unauthenticated users are denied.
 * - Service principals without an explicit permission entry are denied.
 * - Human users without a permission entry are allowed (Trino/adapter enforces).
 * - If rules exist, at least one `Query` rule for the data source must match.
 *
 * @param args - Permission check input.
 * @returns `true` if read access is allowed, otherwise `false`.
 */
export function hasReadPermission({
  context,
  dataSource,
  tableName,
  catalog,
  schema,
}: { context: Context } & PermissionFields): boolean {
  // Unauthenticated → deny
  if (!context.currentUser) {
    return false
  }

  // Find the permission entry for this user (name compared case-insensitively)
  const userPermissions = findPermissionEntry(context)

  // No permission entry
  if (!userPermissions) {
    // Service principals need explicit rules — deny if none configured
    if (context.identity?.isServicePrincipal) {
      return false
    }
    // Human users: allow — the adapter layer enforces its own access control
    return true
  }

  // Find Query rules that target this data source
  const dataSourceRules = userPermissions.permissions.Query.filter(
    (q) => q.dataSource === "*" || q.dataSource === dataSource
  )

  // No Query rules for this data source → allow for humans, deny for SPs
  if (dataSourceRules.length === 0) {
    return !context.identity?.isServicePrincipal
  }

  // Check if any rule set matches the target fields
  const fields: PermissionFields = { dataSource, tableName, catalog, schema }
  return dataSourceRules.some((q) => matchesRules(q.rules, fields))
}

/**
 * Checks whether the current user may perform write operations on a data source table.
 *
 * Authorization model:
 * - Unauthenticated users are denied.
 * - If no user-specific `Mutation` rules exist, write access is denied.
 * - If rules exist, at least one rule for the data source must match.
 *
 * @param args - Permission check input.
 * @returns `true` if write access is allowed, otherwise `false`.
 */
export function hasWritePermission({
  context,
  dataSource,
  tableName,
  catalog,
  schema,
}: { context: Context } & PermissionFields): boolean {
  // Unauthenticated → deny
  if (!context.currentUser) {
    return false
  }

  // Find the permission entry for this user (name compared case-insensitively)
  const userPermissions = findPermissionEntry(context)

  // No permission entry → deny writes (writes require explicit authorization)
  if (!userPermissions) {
    return false
  }

  // Find Mutation rules that target this data source
  const dataSourceRules = userPermissions.permissions.Mutation.filter(
    (m) => m.dataSource === "*" || m.dataSource === dataSource
  )

  // No Mutation rules for this data source → deny
  if (dataSourceRules.length === 0) {
    return false
  }

  // Check if any rule set matches the target fields
  const fields: PermissionFields = { dataSource, tableName, catalog, schema }
  return dataSourceRules.some((m) => matchesRules(m.rules, fields))
}
