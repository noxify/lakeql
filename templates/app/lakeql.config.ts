import { defineConfig } from "@lakeql/config"

import { permissions } from "./src/permissions"

/**
 * LakeQL project configuration.
 *
 * This starter ships empty and runnable. To connect a data source:
 *
 * 1. Install an adapter, e.g. `@lakeql/adapter-trino`.
 * 2. Register it in `adapters` and add an entry to `dataSources`:
 *
 *    import { trinoAdapterDefinition } from "@lakeql/adapter-trino"
 *
 *    export default defineConfig({
 *      sourcePath: "src",
 *      adapters: [trinoAdapterDefinition],
 *      dataSources: {
 *        warehouse: {
 *          adapter: "trino",
 *          connection: {
 *            host: env.TRINO_HOST,
 *            port: env.TRINO_PORT,
 *            catalog: env.TRINO_CATALOG,
 *            auth: { type: "basic", username: env.TRINO_USERNAME, password: env.TRINO_PASSWORD },
 *          },
 *          // Optional: run queries as the signed-in user instead of
 *          // TRINO_USERNAME (Trino must allow the impersonation). With Entra
 *          // ID tokens, import `trinoUserImpersonation` from
 *          // "@lakeql/api/trino-user-impersonation" and add:
 *          // impersonationResolver: trinoUserImpersonation({
 *          //   nameField: "onpremsamaccountname",
 *          //   transform: "lower",
 *          // }),
 *        },
 *      },
 *    })
 *
 * 3. Run `pnpm cli pull` to introspect the source and generate endpoints.
 */
export default defineConfig({
  sourcePath: "src",
  adapters: [],
  dataSources: {},
  auth: { permissions },
})
