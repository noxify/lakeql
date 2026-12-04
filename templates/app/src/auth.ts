import type { TokenResolver } from "@lakeql/config"

import { env } from "./env"

/**
 * Resolves the current user from an incoming request.
 *
 * This is a mock implementation for local development. Replace it with real
 * token verification (e.g. validating a JWT and extracting the user) before
 * deploying. The returned `userName` is used for permission checks and for
 * impersonation against the configured data sources.
 */
export const tokenResolver: TokenResolver = (request) => {
  const authHeader = request.headers.get("authorization")

  if (!authHeader) {
    // Reject unauthenticated requests.
    return null
  }

  // Compare explicitly: with CI set, createEnv skips validation and hands over
  // the raw string, so only the trimmed, case-insensitive "true" may enable it.
  const mockEnabled = String(env.AUTH_MOCK).trim().toLowerCase() === "true"
  if (mockEnabled && authHeader === env.AUTH_MOCK_TOKEN) {
    // Entra ID-shaped human claims: the default identity resolver reads the
    // user name from `preferred_username` and treats `idtyp: "user"` as a
    // human, not a service principal.
    return {
      idtyp: "user",
      preferred_username: "testuser",
      userName: "testuser",
    }
  }

  // Reject invalid tokens (or when mock auth is disabled).
  return null
}
