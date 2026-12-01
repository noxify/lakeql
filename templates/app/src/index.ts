import path from "node:path"

import { createLakeQLApp } from "@lakeql/api/create-app"

import { tokenResolver } from "./auth"

// `createLakeQLApp` loads lakeql.config.ts, builds the runtime and auth
// resolver, composes the API server, and registers SIGTERM/SIGINT shutdown.
// Permission rules and the empty-permissions warning come from the loaded
// config. The only option you usually have to supply is `tokenResolver`.
//
// Want full control? Eject by inlining the wrapper's wiring — the expanded,
// copy-paste form is documented at:
// https://lakeql.dev/docs/api/server-setup/create-lakeql-app#eject
const app = await createLakeQLApp({
  tokenResolver,
  // The config sits one level above this file: lakeql.config.ts next to src/
  // in development, dist/lakeql.config.mjs next to dist/src/ in a build.
  configDir: path.dirname(import.meta.dirname),
  baseDir: import.meta.dirname,
  schemaPath: "./schemas",
  graphqlPath: "/graphql",
  healthCheckEndpoint: "/live",
})

await app.start()
