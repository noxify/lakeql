/**
 * Config registry command metadata — only the command structure, no action handlers.
 */
import { Command } from "@commander-js/extra-typings"

import { createSourcePathOption } from "@/options"

export function buildCreateRegistryCommandStructure() {
  return new Command("create-registry")
    .description(
      "Generates the config registry that lists the data sources, adapters and tables of all generated endpoints"
    )
    .addOption(createSourcePathOption())
}
