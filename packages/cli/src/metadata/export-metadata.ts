/**
 * Export command metadata — only the command structure, no action handlers.
 */
import { Command, Option } from "@commander-js/extra-typings"

export function buildExportCommandStructure() {
  return new Command("export")
    .description(
      "Export an endpoint definition file (JSON, TypeScript or JavaScript) as validated JSON"
    )
    .argument(
      "<file>",
      "Path to a .json, .ts, .mjs or .js definition file to load and validate"
    )
    .addOption(
      new Option(
        "--out <path>",
        "Write the JSON to this file instead of stdout"
      )
    )
    .addOption(
      new Option(
        "--force",
        "Overwrite an existing --out file without prompting"
      ).default(false)
    )
}
