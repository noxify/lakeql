import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import path from "node:path"

import { info, success, warning } from "@lakeql/logger/console"
import { confirm } from "@topcli/prompts"

import { loadConfig, resolveSourcePath } from "@/config"
import { CliError, createAbortError } from "@/errors"
import { generateEndpoint } from "@/pipeline/generate"
import { readEndpointDefinition } from "@/pipeline/load-endpoint-definition"
import { effectiveWriteMethod } from "@/pipeline/schema"
import type {
  EndpointDefinitionFormat,
  FieldDefinition,
} from "@/pipeline/schema"

import { buildCreateEndpointCommandStructure } from "../metadata/create-endpoint-metadata"

/**
 * Formats a list of field definitions into an indented tree string for display.
 *
 * Example output:
 *   event_id: String
 *   timestamp: DateTime
 *   metadata: Object
 *     source: String
 *     version: Float
 *   tags: Array<String>
 *   dimensions: Array<Object>
 *     key: String
 *     value: String
 */
export function formatFieldTree(fields: FieldDefinition[], indent = 0): string {
  const lines: string[] = []
  const prefix = "  ".repeat(indent + 1)

  for (const field of fields) {
    if (field.type === "Object") {
      lines.push(`${prefix}${field.name}: Object`)
      if (field.fields) {
        lines.push(formatFieldTree(field.fields, indent + 1))
      }
    } else if (field.type === "Array") {
      const itemType = field.items?.type ?? "Unknown"
      lines.push(`${prefix}${field.name}: Array<${itemType}>`)
      if (field.items?.type === "Object" && field.items.fields) {
        lines.push(formatFieldTree(field.items.fields, indent + 1))
      }
    } else {
      lines.push(`${prefix}${field.name}: ${field.type}`)
    }
  }

  return lines.filter((line) => line.length > 0).join("\n")
}

/**
 * Formats the mutation line of the definition summary: the load strategy and
 * the effective write method, or `disabled`.
 *
 * @param definition - The validated endpoint definition.
 * @returns For example `append (storage)`, or `disabled`.
 */
export function formatMutationDisplay(
  definition: EndpointDefinitionFormat
): string {
  return definition.mutation
    ? `${definition.mutation.loadStrategy} (${effectiveWriteMethod(definition.mutation)})`
    : "disabled"
}

/**
 * Finds out whether the input file lies inside the output directory, which
 * generation deletes and recreates. Both paths are resolved with `realpath`, so
 * the output directory must exist.
 *
 * @param outputDir - The existing output directory.
 * @param inputPath - The definition file the command was given.
 * @returns The path of the input relative to the output directory, or
 *   `undefined` when the input is outside of it.
 */
export async function inputPathInside(
  outputDir: string,
  inputPath: string
): Promise<string | undefined> {
  const [directory, input] = await Promise.all([
    realpath(outputDir),
    realpath(inputPath),
  ])
  const relative = path.relative(directory, input)
  const isInside =
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  return isInside ? relative : undefined
}

/** Adapter used when no config is read and `--adapter` is not given. */
const FALLBACK_ADAPTER = "trino"

/**
 * The adapter `create-endpoint` writes into `config.ts`, and where it came
 * from.
 */
export interface ResolvedEndpointAdapter {
  /** The adapter to generate for. */
  adapter: string
  /** Where the adapter came from, for the definition summary. */
  origin: string
  /** Whether the adapter was checked against `lakeql.config.ts`. */
  checked: boolean
}

/**
 * Resolves the adapter for a generated endpoint.
 *
 * With the data sources of `lakeql.config.ts`, the data source must exist and
 * its adapter is used. A `--adapter` value must match it. Without them (the
 * command was given `--source-path` and does not read the config), the flag or
 * `"trino"` is used unchecked.
 *
 * @param options.dataSourceName - The data source the definition targets.
 * @param options.adapterFlag - The `--adapter` value, when given.
 * @param options.dataSources - The configured data sources, when the config
 *   was read.
 * @returns The adapter, its origin and whether it was checked.
 * @throws {CliError} `ENDPOINT_UNKNOWN_DATA_SOURCE` when the data source is not
 *   configured, `ENDPOINT_ADAPTER_MISMATCH` when `--adapter` differs from it.
 */
export function resolveEndpointAdapter(options: {
  dataSourceName: string
  adapterFlag: string | undefined
  dataSources: Readonly<Record<string, { adapter: string }>> | undefined
}): ResolvedEndpointAdapter {
  const { dataSourceName, adapterFlag, dataSources } = options

  if (dataSources === undefined) {
    return adapterFlag === undefined
      ? {
          adapter: FALLBACK_ADAPTER,
          origin: `default; not checked, --source-path skips lakeql.config.ts`,
          checked: false,
        }
      : {
          adapter: adapterFlag,
          origin:
            "--adapter; not checked, --source-path skips lakeql.config.ts",
          checked: false,
        }
  }

  const source = Object.hasOwn(dataSources, dataSourceName)
    ? dataSources[dataSourceName]
    : undefined
  if (source === undefined) {
    const configured = Object.keys(dataSources)
    throw new CliError(
      `Data source "${dataSourceName}" is not configured in lakeql.config.ts.`,
      {
        code: "ENDPOINT_UNKNOWN_DATA_SOURCE",
        hint:
          configured.length === 0
            ? "Add the data source to lakeql.config.ts."
            : `Set "dataSource" in the definition to a configured source, or add "${dataSourceName}" to lakeql.config.ts.`,
        details: [
          configured.length === 0
            ? "Configured data sources: none"
            : `Configured data sources: ${configured.map((name) => `"${name}"`).join(", ")}`,
        ],
      }
    )
  }

  if (adapterFlag !== undefined && adapterFlag !== source.adapter) {
    throw new CliError(
      `--adapter "${adapterFlag}" does not match data source "${dataSourceName}", which uses adapter "${source.adapter}".`,
      {
        code: "ENDPOINT_ADAPTER_MISMATCH",
        hint: `Drop --adapter to use "${source.adapter}" from the data source, or set "dataSource" in the definition to the source you mean.`,
      }
    )
  }

  return {
    adapter: source.adapter,
    origin:
      adapterFlag === undefined
        ? `from data source "${dataSourceName}"`
        : `--adapter, matches data source "${dataSourceName}"`,
    checked: true,
  }
}

export default function createEndpointCommand() {
  const program = buildCreateEndpointCommandStructure().action(
    async (opts, command) => {
      const {
        fromFile,
        sourcePath,
        skipRegistry: skipReg,
        force,
        adapter: adapterFlag,
      } = opts
      // `--source-path` defaults to the invocation directory; only an explicit
      // value skips reading lakeql.config.ts. Ask commander instead of comparing
      // paths, because the default comes from INIT_CWD under pnpm.
      const sourcePathGiven =
        command.getOptionValueSource("sourcePath") !== "default"

      // Resolve the file path relative to cwd
      const filePath = path.isAbsolute(fromFile)
        ? fromFile
        : path.resolve(process.cwd(), fromFile)

      // Load (.json, .ts, .mjs, .js) and validate through the shared validator.
      const definition = await readEndpointDefinition(filePath)
      const dataSourceName = definition.dataSource ?? "default"

      // Show summary
      // oxlint-disable-next-line no-console
      console.log(`\n${info("Loaded definition summary:")}`)
      // oxlint-disable-next-line no-console
      console.log(info(`tableName: ${definition.tableName}`))
      // oxlint-disable-next-line no-console
      console.log(info(`catalog: ${definition.catalog}`))
      // oxlint-disable-next-line no-console
      console.log(info(`schema: ${definition.schema}`))
      // A missing dataSource falls back to "default". The API refuses to start
      // when that source is not configured, so make the fallback visible.
      // oxlint-disable-next-line no-console
      console.log(
        definition.dataSource
          ? info(`dataSource: ${definition.dataSource}`)
          : warning(
              `dataSource: default (not set in the definition; set "dataSource" to target another source)`
            )
      )
      // The adapter is written to config.ts and must match the data source's
      // adapter, or the API refuses to start. Without --source-path the command
      // reads lakeql.config.ts anyway (for sourcePath), so take the adapter
      // from the data source and fail here on an unknown source or a mismatch.
      const project = sourcePathGiven ? undefined : await loadConfig()
      const resolved = resolveEndpointAdapter({
        dataSourceName,
        adapterFlag,
        dataSources: project?.config.dataSources,
      })
      const adapterLine = `adapter: ${resolved.adapter} (${resolved.origin})`
      // oxlint-disable-next-line no-console
      console.log(resolved.checked ? info(adapterLine) : warning(adapterLine))

      // Display mutation configuration status
      const mutationDisplay = formatMutationDisplay(definition)
      // oxlint-disable-next-line no-console
      console.log(info(`mutation: ${mutationDisplay}`))

      // oxlint-disable-next-line no-console
      console.log(`\n${info("Fields:")}`)
      // oxlint-disable-next-line no-console
      console.log(info(formatFieldTree(definition.fields)))
      // oxlint-disable-next-line no-console
      console.log("")

      // Generate files
      const resolvedSourcePath = await resolveSourcePath(
        sourcePathGiven ? sourcePath : undefined
      )
      const outputDir = path.join(
        resolvedSourcePath,
        "schemas/custom",
        definition.catalog,
        definition.schema,
        definition.tableName
      )

      // Check if output directory already exists
      if (existsSync(outputDir) && !force) {
        const inside = await inputPathInside(outputDir, filePath)
        const shouldOverwrite = await confirm(
          inside === undefined
            ? `Directory "${outputDir}" already exists. Overwrite?`
            : `Directory "${outputDir}" already exists and contains your input file "${inside}". It will be replaced by a generated endpoint.ts. Overwrite?`
        )
        if (!shouldOverwrite) {
          throw createAbortError(
            "Aborted: endpoint generation was not confirmed."
          )
        }
      }

      await generateEndpoint({
        definition,
        adapter: resolved.adapter,
        outputDir,
        skipRegistry: skipReg,
        sourcePathOverride: sourcePathGiven ? sourcePath : undefined,
        dataSourceName,
      })

      // oxlint-disable-next-line no-console
      console.log(success(`Endpoint generated successfully at: ${outputDir}`))
    }
  )

  return program
}
