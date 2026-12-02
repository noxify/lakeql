/**
 * Create endpoint command metadata — only the command structure, no action handlers.
 */
import { Command, Option } from "@commander-js/extra-typings"

import { createSkipRegistryOption, createSourcePathOption } from "@/options"

export function buildCreateEndpointCommandStructure() {
  return new Command("create-endpoint")
    .description(
      "Create a custom endpoint from a definition file (JSON, or TypeScript / JavaScript using defineEndpoint)"
    )
    .addOption(
      new Option(
        "--from-file <path>",
        "Path to a definition file: a .json file conforming to the Endpoint_Definition_Format, or a .ts/.mjs/.js module whose default export is a definition (for example from defineEndpoint)"
      ).makeOptionMandatory(true)
    )
    .addOption(
      new Option(
        "--adapter <name>",
        'Adapter written to the generated config. Taken from the data source in lakeql.config.ts by default, and must match it when given. With --source-path the config is not read, and the default is "trino"'
      )
    )
    .addOption(createSourcePathOption())
    .addOption(createSkipRegistryOption())
    .addOption(
      new Option(
        "--force",
        "Overwrite existing files without prompting"
      ).default(false)
    )
}
