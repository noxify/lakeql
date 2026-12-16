/**
 * Pull command metadata — only the command structure, no action handlers.
 * This keeps the dependency tree clean for documentation builds.
 */
import { Command, Option } from "@commander-js/extra-typings"

import {
  createCatalogOption,
  collectTable,
  createConcurrencyOption,
  createDataSourceOption,
  createMapFormatOption,
  createSchemaOption,
  createSourcePathOption,
  createTableOption,
  createTableOrSchemaOption,
} from "@/options"

const bulkOption = new Option(
  "--bulk",
  "Run in bulk mode using a config file"
).default(false)

const bulkConfigOption = new Option(
  "--bulk-config <path>",
  "Path to the bulk import config file (default: import.config.{mjs,ts,js,json})"
)

const allowSkippedOption = new Option(
  "--allow-skipped",
  "Do not fail when tables are skipped because their definition is invalid (naming collisions, validation errors). Connection and write errors still fail."
).default(false)

/**
 * Builds the pull command structure (options/arguments) without action handlers.
 * Used for documentation and metadata extraction.
 */
export function buildPullCommandStructure() {
  const program = new Command("pull")
  return program
    .description(
      "Interactive query endpoint generation based on a remote table"
    )
    .addOption(createDataSourceOption())
    .addOption(createCatalogOption())
    .addOption(createTableOrSchemaOption())
    .addOption(createSchemaOption().makeOptionMandatory(false))
    .addOption(
      createTableOption()
        .makeOptionMandatory(false)
        .default([])
        .argParser((value, previous: string[]) => collectTable(value, previous))
    )
    .addOption(
      new Option("--skip-registry", "Skip registry update").default(false)
    )
    .addOption(createSourcePathOption())
    .addOption(createConcurrencyOption())
    .addOption(bulkOption)
    .addOption(bulkConfigOption)
    .addOption(allowSkippedOption)
    .addOption(createMapFormatOption())
}
