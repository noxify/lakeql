/**
 * Startup check that every generated endpoint targets a configured data source
 * with a matching adapter.
 *
 * Without it, a wrong `dataSource` or adapter in a generated `config.ts` only
 * surfaces on the first query, as an error returned to the client. Checking at
 * startup turns that into a clear configuration error before the server
 * accepts requests.
 *
 * @module
 */

import type { LakeQLRuntime } from "@lakeql/config"
import { UnknownDataSourceError } from "@lakeql/config"

import type { EndpointSourceBinding } from "./schema"

/**
 * One generated endpoint whose data-source binding does not match the
 * configuration.
 */
export interface EndpointSourceIssue {
  /** Absolute path of the endpoint's `config` module. */
  configPath: string
  /** Data-source name the endpoint references. */
  dataSource: string
  /** Why the binding is invalid, as a readable sentence. */
  reason: string
}

/**
 * Thrown at startup when one or more generated endpoints reference a data
 * source that is not configured, or one whose adapter differs from the
 * adapter the endpoint was generated for.
 *
 * Lists every problem at once, so they can be fixed in one pass.
 */
export class EndpointSourceError extends Error {
  override readonly name = "EndpointSourceError"

  /** Every endpoint whose binding failed the check. */
  readonly issues: readonly EndpointSourceIssue[]

  /**
   * @param issues - The failed bindings. Must not be empty.
   */
  constructor(issues: readonly EndpointSourceIssue[]) {
    const lines = issues.map(
      (issue) => `  - ${issue.configPath}: ${issue.reason}`
    )
    super(
      `${issues.length} generated endpoint(s) do not match the configured data sources:\n` +
        `${lines.join("\n")}\n` +
        `Regenerate each listed endpoint against a source from lakeql.config.ts: run pull for that source, ` +
        `or run create-endpoint with "dataSource" set in the definition and the source's adapter in --adapter.`
    )
    this.issues = Object.freeze([...issues])
  }
}

/**
 * Checks every endpoint binding against the runtime's data sources.
 *
 * @param sources - Bindings read from the generated `config` modules.
 * @param runtime - The composed runtime that owns the configured data sources.
 * @returns The bindings that failed, in input order. Empty when all match.
 */
export function findEndpointSourceIssues(
  sources: readonly EndpointSourceBinding[],
  runtime: Pick<LakeQLRuntime, "getDataSource">
): EndpointSourceIssue[] {
  const issues: EndpointSourceIssue[] = []

  for (const {
    configPath,
    dataSource,
    adapter,
    maxDecimalPrecision,
  } of sources) {
    let configuredAdapter: string
    let maxPrecision: number | undefined
    try {
      const source = runtime.getDataSource(dataSource)
      configuredAdapter = source.adapter
      maxPrecision = source.capabilities?.decimal?.maxPrecision
    } catch (error) {
      if (error instanceof UnknownDataSourceError) {
        issues.push({ configPath, dataSource, reason: error.message })
        continue
      }
      throw error
    }

    if (configuredAdapter !== adapter) {
      issues.push({
        configPath,
        dataSource,
        reason:
          `generated for adapter "${adapter}", but data source "${dataSource}" ` +
          `uses adapter "${configuredAdapter}"`,
      })
      continue
    }
    if (
      maxDecimalPrecision !== undefined &&
      maxPrecision !== undefined &&
      maxDecimalPrecision > maxPrecision
    ) {
      issues.push({
        configPath,
        dataSource,
        reason:
          `uses Decimal precision ${maxDecimalPrecision}, but data source "${dataSource}" ` +
          `(adapter "${configuredAdapter}") supports at most ${maxPrecision} digits. ` +
          `Lower options.precision of the field, or change the field to Float.`,
      })
    }
  }

  return issues
}

/**
 * Throws when any endpoint binding fails {@link findEndpointSourceIssues}.
 *
 * @param sources - Bindings read from the generated `config` modules.
 * @param runtime - The composed runtime that owns the configured data sources.
 * @throws {EndpointSourceError} When at least one binding does not match.
 */
export function assertEndpointSources(
  sources: readonly EndpointSourceBinding[],
  runtime: Pick<LakeQLRuntime, "getDataSource">
): void {
  const issues = findEndpointSourceIssues(sources, runtime)
  if (issues.length > 0) {
    throw new EndpointSourceError(issues)
  }
}
