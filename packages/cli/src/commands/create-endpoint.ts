import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import path from "node:path"

import { info, success, warning } from "@lakeql/logger/console"
import { confirm } from "@topcli/prompts"

import { resolveSourcePath } from "@/config"
import { createAbortError } from "@/errors"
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

export default function createEndpointCommand() {
  const program = buildCreateEndpointCommandStructure().action(
    async (opts, command) => {
      const {
        fromFile,
        sourcePath,
        skipRegistry: skipReg,
        force,
        adapter,
      } = opts

      // Resolve the file path relative to cwd
      const filePath = path.isAbsolute(fromFile)
        ? fromFile
        : path.resolve(process.cwd(), fromFile)

      // Load (.json, .ts, .mjs, .js) and validate through the shared validator.
      const definition = await readEndpointDefinition(filePath)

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
      // The adapter is written to config.ts and compared with the data source's
      // adapter on every query, so show where the value came from.
      const adapterOrigin =
        command.getOptionValueSource("adapter") === "default"
          ? "default, override with --adapter"
          : "--adapter"
      // oxlint-disable-next-line no-console
      console.log(info(`adapter: ${adapter} (${adapterOrigin})`))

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
        sourcePath === process.cwd() ? undefined : sourcePath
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

      // The adapter comes from `--adapter` (default "trino"), not from the data
      // source: the command only loads lakeql.config.ts for `sourcePath` (and
      // not at all with --source-path) and never resolves data sources. A value
      // that differs from the data source's adapter makes every query fail.
      await generateEndpoint({
        definition,
        adapter,
        outputDir,
        skipRegistry: skipReg,
        sourcePathOverride:
          sourcePath === process.cwd() ? undefined : sourcePath,
        ...(definition.dataSource
          ? { dataSourceName: definition.dataSource }
          : {}),
      })

      // oxlint-disable-next-line no-console
      console.log(success(`Endpoint generated successfully at: ${outputDir}`))
    }
  )

  return program
}
