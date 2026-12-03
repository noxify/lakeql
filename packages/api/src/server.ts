import type { AddressInfo } from "node:net"

import { serve } from "@hono/node-server"
import { createLogger } from "@lakeql/logger"
import dedent from "dedent"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger as honoLogger } from "hono/logger"

import type { ApiRuntimeConfig } from "./config"
import { env } from "./env"
import { REQUEST_ID_HEADER } from "./request-id"
import { createYogaServer, serveYoga } from "./yoga"

const generateUrl = (url: string, info: AddressInfo) =>
  new URL(url, `http://localhost:${info.port}`).toString()

/**
 * The API server instance returned by `createApiServer`.
 */
export interface ApiServer {
  /**
   * The Hono application instance with all routes mounted.
   *
   * @see {@link https://hono.dev/docs/api/hono | Hono API Docs}
   */
  app: Hono
  /** Configured logger instance from `@lakeql/logger`. */
  logger: ReturnType<typeof createLogger>
  /**
   * The GraphQL Yoga server handling `/graphql` requests.
   *
   * @see {@link https://the-guild.dev/graphql/yoga-server/docs | GraphQL Yoga Docs}
   */
  yoga: Awaited<ReturnType<typeof createYogaServer>>
}

export const createApiServer = async (
  options: ApiRuntimeConfig = {}
): Promise<ApiServer> => {
  const logger = createLogger()
  const customLogger = (message: string, ...rest: string[]) => {
    logger.info(message, ...rest)
  }

  const yoga = await createYogaServer(logger, options)

  const app = new Hono()
  const graphqlPath = options.graphqlPath ?? "/graphql"
  const healthCheckEndpoint = options.healthCheckEndpoint ?? "/live"

  app.use("*", honoLogger(customLogger))

  // Health check: a plain 200 so readiness/liveness probes reach it. Yoga's own
  // healthCheckEndpoint lives behind the GraphQL route, which probes never hit.
  app.get(healthCheckEndpoint, (c) => c.text("OK"))

  // Browsers only let JavaScript read cross-origin response headers that are
  // exposed, so expose the request id next to any headers the app lists.
  const middlewares = options.cors
    ? [
        cors({
          ...options.cors,
          exposeHeaders: [
            ...new Set([
              ...(options.cors.exposeHeaders ?? []),
              REQUEST_ID_HEADER,
            ]),
          ],
        }),
      ]
    : []

  app.on(
    ["POST", "GET", "OPTIONS"],
    [graphqlPath, `${graphqlPath}/*`],
    ...middlewares,
    serveYoga({ yoga })
  )

  return {
    app,
    logger,
    yoga,
  }
}

export const startApiServer = async (options: ApiRuntimeConfig = {}) => {
  const { app, yoga } = await createApiServer(options)

  serve(
    {
      fetch: app.fetch,
      port: options.port ?? env.API_PORT,
    },
    (info) => {
      // eslint-disable-next-line no-console
      console.log(
        dedent(`
          * Server URL: ${generateUrl("/", info)}
          * GraphQL Endpoint: ${generateUrl(yoga.graphqlEndpoint, info)}
        `)
      )
    }
  )
}
