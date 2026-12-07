import { existsSync } from "node:fs"
import { rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { generateCode } from "@lakeql/file-generator"
import { generateConfigRegistry } from "@lakeql/file-generator/config-registry"
import { globby } from "globby"

import { resolveSourcePath } from "@/config"

import { buildCreateRegistryCommandStructure } from "../metadata/create-registry-metadata"

export default function configRegistryCommand() {
  const program = buildCreateRegistryCommandStructure().action(
    async ({ sourcePath }) => {
      // CLI parameter overrides config; if default (invocation cwd), use config
      const cliOverride =
        // oxlint-disable-next-line no-restricted-properties
        sourcePath !== process.env.INIT_CWD && sourcePath !== process.cwd()
          ? sourcePath
          : undefined
      await runConfigRegistryGeneration(cliOverride)
    }
  )

  return program
}

export async function runConfigRegistryGeneration(cliOverride?: string) {
  const targetPath = await resolveSourcePath(cliOverride)

  const listedConfigFiles = await globby("schemas/**/config.ts", {
    cwd: targetPath,
    onlyFiles: true,
  })
  // The listing order depends on the file system; sort by UTF-8 bytes of the
  // posix path so the registry is the same on every OS.
  const configFiles = listedConfigFiles.toSorted((a, b) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b))
  )

  // generate the query schema
  const generatedConfigRegistry = generateConfigRegistry({
    configPaths: configFiles.map((ele) => {
      const parsed = path.parse(ele)
      return path.join(parsed.dir, parsed.name)
    }),
  })

  const configRegistryTemplate = await generateCode({
    fileName: "config-registry.ts",
    nodes: generatedConfigRegistry,
  })

  if (existsSync(path.join(targetPath, "config-registry.ts"))) {
    await rm(path.join(targetPath, "config-registry.ts"), {
      force: true,
      recursive: true,
    })
  }
  await writeFile(
    path.join(targetPath, "config-registry.ts"),
    configRegistryTemplate.text
  )
}
