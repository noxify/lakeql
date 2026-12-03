import type { createLogger } from "@lakeql/logger"
import { initContextCache } from "@pothos/core"
import { createYoga } from "graphql-yoga"
import type { MiddlewareHandler } from "hono"

import {
  tokenResolver as defaultTokenResolver,
  hasReadPermission,
  hasWritePermission,
} from "./auth"
import type { ApiRuntimeConfig } from "./config"
import { assertEndpointSources } from "./endpoint-sources"
import { env } from "./env"
import { createErrorLoggingPlugin } from "./error-logging-plugin"
import { entraIdIdentityResolver } from "./identity"
import { createRequestIdPlugin, requestIdsOf } from "./request-id"
import { loadEndpointSources, loadSchema } from "./schema"

export interface ApiYoga {
  fetch: ReturnType<typeof createYoga>["fetch"]
  graphqlEndpoint: string
}

export async function createYogaServer(
  logger: ReturnType<typeof createLogger>,
  options: ApiRuntimeConfig = {}
): Promise<ApiYoga> {
  const resolveToken = options.tokenResolver ?? defaultTokenResolver
  const resolveIdentity = options.identityResolver ?? entraIdIdentityResolver
  const hasReadPermissionResolver =
    options.hasReadPermission ?? hasReadPermission
  const hasWritePermissionResolver =
    options.hasWritePermission ?? hasWritePermission
  const yogaConfig = options.yogaConfig ?? {}
  const permissions = options.permissions ?? []

  const schemaOptions = {
    baseDir: options.baseDir,
    schemaPath: options.schemaPath,
  }
  const schema = await loadSchema(schemaOptions)

  const { runtime } = options

  // Fail before serving requests when a generated endpoint references an
  // unknown data source or one with a different adapter. Without a runtime
  // there is nothing to check against; every query then fails on its own.
  if (runtime) {
    assertEndpointSources(await loadEndpointSources(schemaOptions), runtime)
  }

  return createYoga({
    context: async ({ request }) => {
      const currentUser = await resolveToken(request)
      const identity = currentUser ? await resolveIdentity(currentUser) : null
      const ids = requestIdsOf(request)

      return {
        ...initContextCache(),
        requestId: ids?.requestId,
        clientRequestId: ids?.clientRequestId,
        currentUser: currentUser ?? null,
        identity,
        hasReadPermission: hasReadPermissionResolver,
        hasWritePermission: hasWritePermissionResolver,
        logger,
        permissions,
        getReadStrategy: (name: string) => {
          if (!runtime) {
            throw new Error(
              `Cannot resolve read strategy for "${name}": the API was configured without a runtime. ` +
                `Pass a runtime to defineApiConfig.`
            )
          }
          return runtime.getReadStrategy(name)
        },
        getWriteStrategy: runtime
          ? (name: string) => runtime.getWriteStrategy(name)
          : undefined,
      }
    },
    graphqlEndpoint: options.graphqlPath ?? "/graphql",
    graphiql: env.NODE_ENV === "development",
    healthCheckEndpoint:
      options.healthCheckEndpoint ?? yogaConfig.healthCheckEndpoint ?? "/live",
    landingPage: false,
    logging: env.API_LOGGER === "silent" ? false : env.API_LOGGER,
    maskedErrors: true,
    schema,
    ...yogaConfig,
    // LakeQL assigns the request id itself (createRequestIdPlugin), so the
    // header, error extensions and logs share one id. Set after the spread so
    // yogaConfig cannot re-enable Yoga's own handling next to it.
    requestId: false,
    // Keep LakeQL's plugins even when yogaConfig provides its own; set after
    // the spread so user plugins are appended, not replaced. The request-id
    // plugin runs first so every later plugin sees the id.
    plugins: [
      createRequestIdPlugin(),
      createErrorLoggingPlugin(logger, options.onError),
      ...(yogaConfig.plugins ?? []),
    ],
  }) as ApiYoga
}

export function serveYoga({ yoga }: { yoga: ApiYoga }): MiddlewareHandler {
  // oxlint-disable-next-line require-await
  return async (c, next) => {
    if (c.finalized) {
      return next()
    }
    const req = c.req.raw

    return yoga.fetch(
      req,
      {
        body: c.req.raw.body,
        headers: c.req.header(),
        method: c.req.method,
      },
      c
    )
  }
}
