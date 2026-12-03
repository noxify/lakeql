/**
 * `fabric-obo` — adds the Fabric On-Behalf-Of (OBO) impersonation flow to an
 * existing project, so queries run as the calling user rather than the service
 * principal.
 *
 * The template contributes the `@azure/identity` dependency, the `OBO_*` env
 * vars + schema entries, and a static `src/fabric-impersonation-resolver.ts`. The
 * resolver keys off the adapter name (not a data-source name), so one file
 * serves every Fabric source. Wiring the resolver onto the data source and the
 * env schema are guidance-only (R5a): the template prints the exact edits and
 * the out-of-repo Azure follow-up instead of touching user-authored files.
 */

import type { Op } from "../ops"
import type { FeatureContext, FeatureResult, FeatureTemplate } from "./types"

/** npm package providing the Fabric adapter; its presence marks a Fabric project. */
const FABRIC_ADAPTER_PACKAGE = "@lakeql/adapter-fabric"

/** Exact `@azure/identity` version pinned to match the workspace (no caret). */
const AZURE_IDENTITY_VERSION = "4.14.1"

/** Default OBO scope for a Fabric Warehouse (Azure SQL Database). */
const DEFAULT_OBO_SCOPE = "https://database.windows.net/.default"

/** The OBO resolver, lifted verbatim from the fabric-only example. */
const IMPERSONATION_RESOLVER = `import {
  AuthenticationError as AzureAuthenticationError,
  OnBehalfOfCredential,
} from "@azure/identity"
import { AuthorizationError } from "@lakeql/api/authorization-error"
import type { ImpersonationResolver } from "@lakeql/config"
import { AuthenticationError } from "@lakeql/datasource"

import { env } from "./env"

/**
 * Resolves per-request Fabric credentials using the OAuth2 On-Behalf-Of (OBO)
 * flow, so queries run as the calling user rather than the service principal.
 *
 * Flow:
 * 1. A Service Principal request (technical user) skips impersonation and
 *    falls back to the data source's configured service credentials.
 * 2. For a user request, the raw user token captured by the token resolver
 *    (\`currentUser.__rawToken\`) is exchanged — via a confidential OBO app
 *    (\`OBO_*\`) — for a Fabric-scoped bearer token.
 * 3. The exchanged token is returned as \`requestAuth\`, which the Fabric
 *    adapter uses as the bearer token for that request.
 *
 * Returning \`null\` means "no impersonation" — the request uses the configured
 * service credentials. This is only ever returned for requests that are not
 * subject to OBO (service principals, non-Fabric adapters).
 *
 * A human user that reached this resolver has already been authenticated, so a
 * failed OBO exchange is a misconfiguration, not a pass-through: the resolver
 * throws an \`AuthenticationError\` rather than silently falling back to the
 * broader service credentials, which would bypass the user's own Fabric
 * row-level access. The thrown error surfaces to the client as a
 * \`PERMISSION_DENIED\` (HTTP 403) GraphQL error.
 *
 * A rejected exchange is mapped by its OAuth2 error code. \`invalid_grant\`
 * means the user token itself is expired, invalid or revoked: the client gets
 * 401 \`UNAUTHENTICATED\` and should sign in again. \`interaction_required\`
 * and \`consent_required\` mean the user has not consented: the client gets
 * 403. Any other failure (for example a wrong client secret) is a server
 * problem and is re-thrown, so the client gets a masked 500. In every case the
 * Azure error is in the server log.
 *
 * @throws {AuthorizationError} If the user token is rejected (\`invalid_grant\`).
 * @throws {AuthenticationError} If a non-service-principal Fabric request has
 * no \`__rawToken\` to exchange, if consent is missing, or if the OBO
 * exchange yields no token.
 */
export const fabricImpersonationResolver: ImpersonationResolver = async ({
  currentUser,
  isServicePrincipal,
  adapter,
  dataSource,
}) => {
  // Technical users already authenticate as themselves; nothing to exchange.
  if (isServicePrincipal) {
    return null
  }

  // OBO only applies to Fabric sources; other adapters pass through.
  if (adapter !== "fabric") {
    return null
  }

  const userToken = currentUser.__rawToken as string | undefined
  if (!userToken) {
    // An authenticated human reached OBO without a user assertion to exchange.
    // Fail closed instead of falling back to service credentials, which would
    // run the query with broader access than the user is entitled to.
    throw new AuthenticationError(
      "Fabric OBO: no user assertion (__rawToken) available for an authenticated user. " +
        "Ensure the token resolver attaches the raw bearer token as \`__rawToken\`.",
      adapter,
      dataSource
    )
  }

  const credential = new OnBehalfOfCredential({
    tenantId: env.OBO_TENANT_ID,
    clientId: env.OBO_CLIENT_ID,
    clientSecret: env.OBO_CLIENT_SECRET,
    userAssertionToken: userToken,
  })

  let tokenResponse
  try {
    tokenResponse = await credential.getToken(env.OBO_FABRIC_SCOPE)
  } catch (error) {
    const code =
      error instanceof AzureAuthenticationError
        ? error.errorResponse.error
        : undefined
    if (code === "invalid_grant") {
      // The user token is expired, invalid or revoked: 401, sign in again.
      throw new AuthorizationError("unauthenticated", {
        scope: "impersonation",
        detail: error,
      })
    }
    if (code === "interaction_required" || code === "consent_required") {
      throw new AuthenticationError(
        "Fabric OBO: the user has not consented to the delegated permissions.",
        adapter,
        dataSource,
        { cause: error }
      )
    }
    // A server-side problem (configuration, network): masked 500, logged.
    throw error
  }
  if (!tokenResponse?.token) {
    // The OBO exchange succeeded structurally but returned no token. For an
    // authenticated human this is a failure, not a pass-through: fail closed
    // instead of falling back to service credentials.
    throw new AuthenticationError(
      "Fabric OBO: the on-behalf-of token exchange returned no access token.",
      adapter,
      dataSource
    )
  }

  return { requestAuth: { type: "bearer", token: tokenResponse.token } }
}
`

/** Whether the project depends on the Fabric adapter package. */
function hasFabricAdapter(ctx: FeatureContext): boolean {
  const deps = {
    ...ctx.packageJson.dependencies,
    ...ctx.packageJson.devDependencies,
  }
  return FABRIC_ADAPTER_PACKAGE in deps
}

/**
 * Build the guidance-only wiring steps. The guidance is generic over data
 * sources: the user attaches the resolver to each of their Fabric sources,
 * which they can see directly in `lakeql.config.ts`. The template never reads
 * the config, so it names no specific source.
 */
function wiringSteps(): string[] {
  const importLine =
    "Add this import to lakeql.config.ts:\n" +
    '    import { fabricImpersonationResolver } from "./src/fabric-impersonation-resolver"'

  // The config property is always `impersonationResolver`; its value is the
  // adapter-prefixed export, so multiple adapters' resolvers can coexist.
  const attachProperty =
    "    impersonationResolver: fabricImpersonationResolver,"

  return [
    importLine,
    `Attach the resolver to each of your Fabric data sources in lakeql.config.ts by adding this property:\n${attachProperty}`,
  ]
}

/**
 * The `fabric-obo` feature template.
 *
 * Requires the Fabric adapter (`@lakeql/adapter-fabric`) as a project
 * dependency; otherwise `checkPreconditions` throws so the CLI boundary can
 * surface an actionable error and write nothing. The wiring guidance is generic
 * over data sources, so the template declares no inputs and reads no config.
 */
export const fabricOboTemplate: FeatureTemplate = {
  id: "fabric-obo",
  description:
    "Add the Fabric On-Behalf-Of (OBO) impersonation flow so queries run as the calling user.",

  checkPreconditions: (ctx) => {
    if (!hasFabricAdapter(ctx)) {
      throw new Error(
        `fabric-obo requires the Fabric adapter; add "${FABRIC_ADAPTER_PACKAGE}" to your project dependencies first.`
      )
    }
  },

  build: (): FeatureResult => {
    const ops: Op[] = [
      {
        type: "addDeps",
        deps: { "@azure/identity": AZURE_IDENTITY_VERSION },
      },
      {
        type: "addEnvVars",
        group: "On-Behalf-Of (OBO) for Fabric",
        vars: {
          OBO_CLIENT_ID: '"your-obo-client-id"',
          OBO_CLIENT_SECRET: '"your-obo-client-secret"',
          OBO_FABRIC_SCOPE: `"${DEFAULT_OBO_SCOPE}"`,
          OBO_TENANT_ID: '"your-obo-tenant-id"',
        },
      },
      {
        type: "addEnvSchema",
        schema: {
          OBO_CLIENT_ID: "string().min(1)",
          OBO_CLIENT_SECRET: "string().min(1)",
          OBO_FABRIC_SCOPE: `string().default("${DEFAULT_OBO_SCOPE}")`,
          OBO_TENANT_ID: "string().min(1)",
        },
      },
      {
        type: "addFile",
        path: "src/fabric-impersonation-resolver.ts",
        content: IMPERSONATION_RESOLVER,
      },
    ]

    const nextSteps: string[] = [
      "Install dependencies so the newly added @azure/identity is available before you wire up the resolver (for example `npm install`, `pnpm install`, or `yarn`).",
      ...wiringSteps(),
      "Copy the new OBO_* keys from .env.example into your .env and fill in the values from your OBO app registration.",
      'In Azure, register (or reuse) a confidential app for the OBO exchange and grant it delegated permissions: "Azure SQL Database" and "Azure Storage", each with "user_impersonation".',
      "Consent to those delegated permissions on first sign-in. If your tenant restricts user consent (or the scope is admin-restricted), an administrator must grant admin consent in the Azure portal.",
      `Set OBO_FABRIC_SCOPE to the scope your workload needs: "${DEFAULT_OBO_SCOPE}" for a Fabric Warehouse, or the Power BI scope "https://analysis.windows.net/powerbi/api/.default" for Lakehouse-only access.`,
    ]

    return { ops, nextSteps }
  },
}
