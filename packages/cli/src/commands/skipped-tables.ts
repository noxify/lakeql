import { warning } from "@lakeql/logger/console"

import { CliError } from "@/errors"
/**
 * A table that `pull` did not generate because its definition is invalid.
 */
export interface SkippedPullTable {
  /** The fully qualified table name, for the report. */
  table: string
  /** One line per reason, already formatted. */
  reasons: string[]
}
/**
 * Reports the tables a pull skipped. Skipped tables are validation failures
 * (naming collisions and invalid definitions); connection and write errors are
 * thrown while pulling and never end up here.
 *
 * @param skipped - The tables skipped across the whole command.
 * @param allowSkipped - Whether `--allow-skipped` was given.
 * @throws {CliError} With `BULK_PULL_PARTIAL_FAILURE` when tables were skipped
 *   and `allowSkipped` is false.
 */
export function reportSkippedTables(
  skipped: readonly SkippedPullTable[],
  allowSkipped: boolean
): void {
  if (skipped.length === 0) {
    return
  }
  const details = skipped.map(
    ({ table, reasons }) => `${table}:\n${reasons.join("\n")}`
  )
  if (allowSkipped) {
    // oxlint-disable-next-line no-console
    console.log(
      warning(`${skipped.length} table(s) skipped:\n${details.join("\n")}`)
    )
    return
  }
  throw new CliError(
    `${skipped.length} table(s) were not generated because their definition is invalid.`,
    {
      code: "BULK_PULL_PARTIAL_FAILURE",
      details,
      hint: "Define these tables with create-endpoint (explicit column and a valid name), or pass --allow-skipped to ignore them.",
    }
  )
}
