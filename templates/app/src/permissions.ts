import type { Permission } from "@lakeql/config"
/**
 * Permission rules for technical users.
 *
 * Imported by `lakeql.config.ts` and forwarded to the API as
 * `auth.permissions`, so this file is load-critical: deleting it breaks config
 * loading. Keep it even while empty.
 *
 * Empty by default — every request runs as the resolved user with no
 * table-level restrictions declared here. Add entries to grant a technical
 * user scoped read/write access.
 *
 * `createPermission` can be typed against your generated endpoints, so the
 * editor completes data sources, catalogs, schemas and tables. The types come
 * from `config-registry.ts`, which `pull` and `create-endpoint` write next to
 * this file. Import it with `import type` only: a value import would make
 * config loading fail while the registry is missing (before the first `pull`)
 * or points at a deleted endpoint. While the registry is empty, the builder
 * accepts any string. Example:
 *
 *   import { createPermission } from "@lakeql/api/helpers"
 *   import type { allConfigs } from "./config-registry"
 *
 *   const permission = createPermission<typeof allConfigs>()
 *
 *   export const permissions: Permission[] = [
 *     {
 *       name: "testuser",
 *       useSystemUser: false,
 *       permissions: {
 *         Query: [
 *           permission("warehouse", (rule) => [
 *             rule({ schema: "sales", tables: ["orders"] }),
 *           ]),
 *         ],
 *         Mutation: [],
 *       },
 *     },
 *   ]
 *
 * Without the registry, pass the data source directly:
 * `createPermission("warehouse", (rule) => [...])`.
 */
export const permissions: Permission[] = []
