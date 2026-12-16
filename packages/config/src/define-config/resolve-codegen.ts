import type { MapFormat } from "@lakeql/datasource"

import { DataSourceConfigError } from "../errors/data-source-config-error"

/**
 * Code-generation options of `lakeql.config.ts`, read by `pull` and
 * `bulk-pull`. Set globally (`codegen`) or per data source
 * (`dataSources.<name>.codegen`).
 */
export interface CodegenConfig {
  /**
   * The GraphQL form of map columns in generated endpoint definitions:
   * `"entries"` (a list of `{ key, value }` objects) or `"object"` (one JSON
   * object). Unset falls back to the adapter default, then to `"entries"`.
   */
  mapFormat?: MapFormat
}

/**
 * The code-generation defaults an adapter definition declares. Used when
 * neither the data source nor the global config sets the option.
 */
export type CodegenDefaults = CodegenConfig

/** The valid values of `mapFormat`. */
export const MAP_FORMATS = ["entries", "object"] as const

/**
 * Validates a raw `codegen` block and returns its `mapFormat`.
 *
 * @param raw - The raw `codegen` value; `undefined` means unset.
 * @param sourceName - The data-source name, or `"<global>"`, for the error.
 * @param adapterName - The adapter name, for the error.
 * @returns The map format, or `undefined` when unset.
 * @throws {DataSourceConfigError} When the block is not an object or the
 *   value is not one of {@link MAP_FORMATS}.
 */
export function readCodegenMapFormat(
  raw: unknown,
  sourceName: string,
  adapterName: string | undefined
): MapFormat | undefined {
  if (raw === undefined) {
    return undefined
  }
  const where =
    sourceName === "<global>"
      ? "codegen"
      : `Data source "${sourceName}": codegen`
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new DataSourceConfigError(
      `${where} must be an object`,
      sourceName,
      adapterName,
      new TypeError("codegen must be an object")
    )
  }
  const { mapFormat } = raw as { mapFormat?: unknown }
  if (mapFormat === undefined) {
    return undefined
  }
  if (!MAP_FORMATS.some((format) => format === mapFormat)) {
    throw new DataSourceConfigError(
      `${where}.mapFormat must be "entries" or "object", received ${JSON.stringify(mapFormat)}`,
      sourceName,
      adapterName,
      new RangeError(`codegen.mapFormat is invalid`)
    )
  }
  return mapFormat as MapFormat
}

/**
 * Resolves the map format of one data source from the config tiers: the data
 * source's own `codegen.mapFormat`, then the global `codegen.mapFormat`, then
 * the adapter's `codegenDefaults.mapFormat`. The CLI flag and the final
 * `"entries"` fallback are applied by the CLI.
 *
 * @param input - The raw tiers and the names for error context.
 * @returns The resolved map format, or `undefined` when no tier sets one.
 * @throws {DataSourceConfigError} When a tier holds an invalid value.
 */
export function resolveMapFormat(input: {
  sourceName: string
  adapterName: string | undefined
  perSource: unknown
  global: unknown
  adapterDefaults: unknown
}): MapFormat | undefined {
  const { sourceName, adapterName } = input
  return (
    readCodegenMapFormat(input.perSource, sourceName, adapterName) ??
    readCodegenMapFormat(input.global, "<global>", adapterName) ??
    readCodegenMapFormat(input.adapterDefaults, sourceName, adapterName)
  )
}

/**
 * The `codegen` entry of a normalized data source: `{ codegen: { mapFormat } }`
 * when a tier sets a format, otherwise an empty object so the key stays absent.
 *
 * @param input - The tiers, as for {@link resolveMapFormat}.
 * @returns An object to spread or assign into the normalized source.
 */
export function codegenEntry(input: Parameters<typeof resolveMapFormat>[0]): {
  codegen?: CodegenConfig
} {
  const mapFormat = resolveMapFormat(input)
  return mapFormat === undefined ? {} : { codegen: { mapFormat } }
}
