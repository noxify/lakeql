import { printEndpointSource } from "@lakeql/endpoint/print"

import { exportToJson } from "./io"
import type { EditorState } from "./model"

/**
 * Outcome of a copy-as-code attempt.
 *
 * On success, `source` is the TypeScript source of a `defineEndpoint` call. On
 * failure (the export gate blocked it), `errors` is the same list the JSON
 * export reports.
 */
export type SourceResult =
  | { ok: true; source: string }
  | { ok: false; errors: string[] }

/**
 * Prints the current state as TypeScript source using `defineEndpoint`, gated
 * on the same validity check as the JSON export.
 *
 * The Studio only prints code; it never reads or runs it. A code-based
 * definition reaches the Studio as JSON, produced by the CLI `export` command.
 *
 * @param state - The live editor state.
 * @returns A {@link SourceResult}: the source, or the export gate's errors.
 */
export function toSource(state: EditorState): SourceResult {
  const exported = exportToJson(state)
  if (!exported.ok) {
    return { ok: false, errors: exported.errors }
  }
  return { ok: true, source: printEndpointSource(exported.definition) }
}
