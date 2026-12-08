import type {
  IdentityResolver,
  JWTPayload,
  ResolvedIdentity,
} from "@lakeql/config"

/**
 * Default identity resolver for Microsoft Entra ID (Azure AD) tokens.
 *
 * Extracts `userName` from the token using a fallback chain:
 * 1. `onpremsamaccountname` — synced on-prem AD account
 * 2. `preferred_username` — Entra ID UPN
 * 3. `azp` — authorized party (client ID for app-only tokens)
 * 4. `"unknown"` — fallback when none of the above are present
 *
 * Determines service principal status, failing closed:
 * - `idtyp` is `"user"`: a human, whatever other claims exist.
 * - `idtyp` is absent: a service principal when no `onpremsamaccountname`
 *   claim exists (heuristic: app-only tokens lack user-linked claims),
 *   otherwise a human.
 * - anything else (`"app"`, `"App"`, `"device"`, an array, an unknown
 *   value): a service principal. Only `"user"` and `"app"` are documented.
 *
 * @param token - Decoded JWT payload from the token resolver.
 * @returns Resolved identity with userName and isServicePrincipal flag.
 */
export const entraIdIdentityResolver: IdentityResolver = (
  token: JWTPayload
): ResolvedIdentity => {
  const userName =
    asString(token.onpremsamaccountname) ??
    asString(token.preferred_username) ??
    asString(token.azp) ??
    "unknown"

  const isServicePrincipal =
    token.idtyp === undefined
      ? !token.onpremsamaccountname
      : token.idtyp !== "user"

  return {
    userName,
    isServicePrincipal,
  }
}

/** Safely narrow an unknown claim value to string. */
function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

/** Longest `idtyp` description kept for the log. */
const IDTYP_LOG_MAX_LENGTH = 80
/**
 * Describes an `idtyp` claim the default resolver does not recognize, for a
 * log entry.
 *
 * @param token - Decoded JWT payload.
 * @returns The claim as a short JSON text, or `undefined` when `idtyp` is
 *   absent or one of the documented values `"user"` and `"app"`.
 */
export function unknownIdtyp(token: JWTPayload): string | undefined {
  const { idtyp } = token
  if (idtyp === undefined || idtyp === "user" || idtyp === "app") {
    return undefined
  }
  const text = JSON.stringify(idtyp) ?? String(idtyp)
  return text.slice(0, IDTYP_LOG_MAX_LENGTH)
}
