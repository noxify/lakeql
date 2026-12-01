import { existsSync } from "node:fs"
import { rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { SUPPORTED_CONFIG_EXTENSIONS } from "@lakeql/config"
import { info, success, warning } from "@lakeql/logger/console"
import { question, select } from "@topcli/prompts"

import { getInvocationCwd } from "@/path-utils"

import { buildInitCommandStructure } from "./init-metadata"

const CONFIG_BASE = "lakeql.config"

/** Formats `init` can write. Both are module formats the loader accepts. */
const INIT_FORMATS = ["ts", "mjs"] as const
type InitFormat = (typeof INIT_FORMATS)[number]

interface InitConfig {
  sourcePath: string
}

/**
 * The config source. It is valid TypeScript and valid ES module JavaScript,
 * so `.ts` and `.mjs` share it.
 */
function serializeConfig(config: InitConfig): string {
  return [
    `import { defineConfig } from "@lakeql/config"`,
    ``,
    `export default defineConfig({`,
    `  sourcePath: ${JSON.stringify(config.sourcePath)},`,
    `  adapters: [],`,
    `  dataSources: {},`,
    `})`,
    ``,
  ].join("\n")
}

/** Every config file in `cwd` that the loader would consider. */
function findExistingConfigs(cwd: string): string[] {
  return SUPPORTED_CONFIG_EXTENSIONS.map(
    (ext) => `${CONFIG_BASE}${ext}`
  ).filter((name) => existsSync(path.join(cwd, name)))
}

export default function initCommand() {
  const program = buildInitCommandStructure().action(async () => {
    const cwd = getInvocationCwd()

    // A JSON config is not supported by the loader. Name it, so a leftover file
    // from an earlier version does not look like a working config.
    const jsonConfig = `${CONFIG_BASE}.json`
    if (existsSync(path.join(cwd, jsonConfig))) {
      // oxlint-disable-next-line no-console
      console.log(
        warning(
          `${jsonConfig} is not supported and is ignored. Delete it after the new config is in place.`
        )
      )
    }

    const existing = findExistingConfigs(cwd)

    if (existing.length > 0) {
      const overwrite = await select(
        `${existing.join(", ")} already exists. Overwrite?`,
        {
          choices: [
            { label: "Yes", value: "yes" },
            { label: "No", value: "no" },
          ],
        }
      )

      if (overwrite === "no") {
        // oxlint-disable-next-line no-console
        console.log(info("Aborted."))
        return
      }
    }

    const format: InitFormat = await select("Config format:", {
      choices: [
        { label: `${CONFIG_BASE}.ts (recommended)`, value: "ts" },
        { label: `${CONFIG_BASE}.mjs`, value: "mjs" },
      ],
    })

    // Detect if a src directory exists
    const hasSrc = existsSync(path.join(cwd, "src"))

    let resolvedSourcePath: string

    if (hasSrc) {
      resolvedSourcePath = "src"
      // oxlint-disable-next-line no-console
      console.log(
        info(`Detected src/ directory - generated code will be placed in src/`)
      )
    } else {
      const sourcePath = await select(
        "Where should generated code be placed?",
        {
          choices: [
            { label: "./ (project root)", value: "." },
            { label: "Custom path", value: "__custom__" },
          ],
        }
      )

      resolvedSourcePath = sourcePath

      if (sourcePath === "__custom__") {
        const customPath = await question(
          "Enter the source path (relative to project root):",
          {
            defaultValue: ".",
          }
        )
        resolvedSourcePath = customPath
      }
    }

    const fileName = `${CONFIG_BASE}.${format}`
    const configPath = path.join(cwd, fileName)

    await writeFile(
      configPath,
      serializeConfig({ sourcePath: resolvedSourcePath })
    )

    // The user confirmed the overwrite. Remove configs with another extension,
    // so the loader cannot pick a stale one over the new file.
    for (const name of existing) {
      if (name === fileName) {
        continue
      }
      // oxlint-disable-next-line no-await-in-loop
      await rm(path.join(cwd, name), { force: true })
      // oxlint-disable-next-line no-console
      console.log(info(`Removed ${name}`))
    }

    // oxlint-disable-next-line no-console
    console.log(success(`Created ${fileName} at ${configPath}`))
  })

  return program
}
