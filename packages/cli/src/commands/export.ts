import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

import { success } from "@lakeql/logger/console"
import { confirm } from "@topcli/prompts"

import { createAbortError } from "@/errors"
import { readEndpointDefinition } from "@/pipeline/load-endpoint-definition"
import { serializeDeterministic } from "@/pipeline/serialize"

import { buildExportCommandStructure } from "../metadata/export-metadata"

export default function exportCommand() {
  return buildExportCommandStructure().action(async (file, opts) => {
    const { out, force } = opts

    const filePath = path.isAbsolute(file)
      ? file
      : path.resolve(process.cwd(), file)

    const definition = await readEndpointDefinition(filePath)
    const json = serializeDeterministic(definition)

    if (out === undefined) {
      process.stdout.write(json)
      return
    }

    const outPath = path.isAbsolute(out)
      ? out
      : path.resolve(process.cwd(), out)
    if (existsSync(outPath) && !force) {
      const shouldOverwrite = await confirm(
        `File "${outPath}" already exists. Overwrite?`
      )
      if (!shouldOverwrite) {
        throw createAbortError("Aborted: export was not confirmed.")
      }
    }

    await mkdir(path.dirname(outPath), { recursive: true })
    await writeFile(outPath, json, "utf-8")
    // oxlint-disable-next-line no-console
    console.log(success(`Definition exported to: ${outPath}`))
  })
}
