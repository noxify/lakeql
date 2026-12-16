import path from "node:path"
import { pathToFileURL } from "node:url"

import { globby } from "globby"

import { builder } from "./builder"

export interface SchemaLoadOptions {
  baseDir?: string
  schemaPath?: string
}

/**
 * Thrown by {@link loadSchema} when no generated schema files are found under
 * the resolved schema directory.
 *
 * This is an expected configuration state (for example, a freshly scaffolded
 * project before the first pull), not an internal failure. Consumers can catch
 * it to print a concise message instead of a stack trace.
 */
export class SchemaFilesNotFoundError extends Error {
  override readonly name = "SchemaFilesNotFoundError"

  /** The resolved absolute directory that was searched. */
  readonly schemaDir: string

  /**
   * @param schemaDir - The resolved absolute directory that was searched.
   */
  constructor(schemaDir: string) {
    super(
      `No schema files found under '${schemaDir}'.\n` +
        `Generate them from your data sources first by running the pull command ` +
        `(e.g. \`lakeql pull\` / \`pnpm cli pull\`), then start the server again. ` +
        `If your schemas live elsewhere, set 'schemaPath' in defineApiConfig to point at them.\n` +
        `Checked patterns: schemas/**/{query,mutation}-schema.{ts,js,mjs} and **/{query,mutation}-schema.{ts,js,mjs}`
    )
    this.schemaDir = schemaDir
  }
}

/**
 * The data-source binding of one generated endpoint, read from the
 * `sourceConfig` export of the `config` module next to its schema files.
 */
export interface EndpointSourceBinding {
  /** Absolute path of the `config` module the binding was read from. */
  configPath: string
  /** Configured data-source name the endpoint queries. */
  dataSource: string
  /** Adapter the endpoint was generated for. */
  adapter: string
  /**
   * The largest `Decimal` precision of the endpoint, read from the
   * `maxDecimalPrecision` export of its `config` module. Absent for an
   * endpoint without a `Decimal` field and for one generated before the
   * export existed; the startup check then skips the precision.
   */
  maxDecimalPrecision?: number
}

interface LoadedSchema {
  schema: ReturnType<typeof builder.toSchema>
  sources: EndpointSourceBinding[]
}

const schemaCache = new Map<string, Promise<LoadedSchema>>()

/** Reads the `sourceConfig` binding from a loaded config module, if any. */
function toSourceBinding(
  configPath: string,
  module: unknown
): EndpointSourceBinding | undefined {
  if (typeof module !== "object" || module === null) {
    return undefined
  }
  const { sourceConfig } = module as { sourceConfig?: unknown }
  if (typeof sourceConfig !== "object" || sourceConfig === null) {
    return undefined
  }
  const { dataSource, adapter } = sourceConfig as {
    dataSource?: unknown
    adapter?: unknown
  }
  if (typeof dataSource !== "string" || typeof adapter !== "string") {
    return undefined
  }
  const { maxDecimalPrecision } = module as { maxDecimalPrecision?: unknown }
  if (
    typeof maxDecimalPrecision === "number" &&
    Number.isInteger(maxDecimalPrecision) &&
    maxDecimalPrecision > 0
  ) {
    return { configPath, dataSource, adapter, maxDecimalPrecision }
  }
  return { configPath, dataSource, adapter }
}

/**
 * Loads the `sourceConfig` of every generated endpoint folder that contains
 * one of the given schema files. Hand-written schema folders without a
 * `config` module, or whose `config` has no `sourceConfig`, are skipped.
 */
async function loadSourceBindings(
  schemaFiles: string[]
): Promise<EndpointSourceBinding[]> {
  const folders = [...new Set(schemaFiles.map((file) => path.dirname(file)))]
  const sources: EndpointSourceBinding[] = []

  for (const folder of folders) {
    // oxlint-disable-next-line no-await-in-loop
    const [configPath] = await globby(["config.{ts,js,mjs}"], {
      absolute: true,
      cwd: folder,
      onlyFiles: true,
    })
    if (configPath === undefined) {
      continue
    }
    // The schema files already imported this module, so this hits the cache.
    // oxlint-disable-next-line no-await-in-loop
    const configModule: unknown = await import(pathToFileURL(configPath).href)
    const binding = toSourceBinding(configPath, configModule)
    if (binding) {
      sources.push(binding)
    }
  }

  return sources
}

function resolveSchemaDir({ baseDir, schemaPath }: SchemaLoadOptions = {}) {
  const base = baseDir ?? process.cwd()

  // No schemaPath → look in the consumer's base directory. (Never
  // import.meta.dirname, which points inside the installed @lakeql/api
  // package and can only ever yield SchemaFilesNotFoundError.)
  if (!schemaPath) {
    return base
  }

  if (path.isAbsolute(schemaPath)) {
    return schemaPath
  }

  return path.resolve(base, schemaPath)
}

async function buildSchema(schemaDir: string): Promise<LoadedSchema> {
  const schemaFiles = await globby(
    [
      "schemas/**/query-schema.{ts,js,mjs}",
      "schemas/**/mutation-schema.{ts,js,mjs}",
      "**/query-schema.{ts,js,mjs}",
      "**/mutation-schema.{ts,js,mjs}",
    ],
    {
      absolute: true,
      cwd: schemaDir,
      ignore: ["**/node_modules/**"],
      onlyFiles: true,
    }
  )

  const uniqueSchemaFiles = [...new Set(schemaFiles)]

  if (uniqueSchemaFiles.length === 0) {
    throw new SchemaFilesNotFoundError(schemaDir)
  }

  const hasMutationSchemas = uniqueSchemaFiles.some((f) =>
    f.includes("mutation-schema")
  )

  // Register mutationType only when mutation schema files exist.
  // Pothos requires at least one field on a type — registering mutationType
  // without any mutationFields causes "Type Mutation must define one or more fields".
  if (hasMutationSchemas) {
    builder.mutationType({})
  }

  for (const filePath of uniqueSchemaFiles) {
    // oxlint-disable-next-line no-await-in-loop
    await import(pathToFileURL(filePath).href)
  }

  const sources = await loadSourceBindings(uniqueSchemaFiles)

  return { schema: builder.toSchema(), sources }
}

function loadCached(options: SchemaLoadOptions): Promise<LoadedSchema> {
  const schemaDir = resolveSchemaDir(options)

  let loaded = schemaCache.get(schemaDir)
  if (!loaded) {
    const pending = buildSchema(schemaDir)
    loaded = pending
    schemaCache.set(schemaDir, pending)
    // A rejected load must not stay cached; a later call retries.
    pending.catch(() => {
      if (schemaCache.get(schemaDir) === pending) {
        schemaCache.delete(schemaDir)
      }
    })
  }
  return loaded
}

/**
 * Imports every generated query and mutation schema file under the schema
 * directory and builds the GraphQL schema. The result is cached per directory.
 *
 * @param options - Base directory and optional schema path.
 * @returns The built GraphQL schema.
 * @throws {SchemaFilesNotFoundError} When no schema files are found.
 */
export async function loadSchema(options: SchemaLoadOptions = {}) {
  const { schema } = await loadCached(options)
  return schema
}

/**
 * Returns the data-source binding of every generated endpoint under the schema
 * directory, read from each folder's `config` module. Shares the cache of
 * {@link loadSchema}, so the schema files are imported only once.
 *
 * @param options - Base directory and optional schema path.
 * @returns One binding per generated endpoint folder that has a `sourceConfig`.
 * @throws {SchemaFilesNotFoundError} When no schema files are found.
 */
export async function loadEndpointSources(
  options: SchemaLoadOptions = {}
): Promise<EndpointSourceBinding[]> {
  const { sources } = await loadCached(options)
  return sources
}
