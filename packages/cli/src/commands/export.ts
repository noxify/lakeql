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

    await mkdir(path.dirname(outPath), { recursive: true })
    // Without --force, create the file exclusively (`wx`), so the existence
    // check and the write are one step. Only an existing file (EEXIST) asks
    // before it is overwritten.
    const created = force ? false : await writeExclusive(outPath, json)
    if (!created) {
      if (!force) {
        const shouldOverwrite = await confirm(
          `File "${outPath}" already exists. Overwrite?`
        )
        if (!shouldOverwrite) {
          throw createAbortError("Aborted: export was not confirmed.")
        }
      }
      await writeFile(outPath, json, "utf-8")
    }
    // oxlint-disable-next-line no-console
    console.log(success(`Definition exported to: ${outPath}`))
  })
}

/**
 * Writes a file only when it does not exist yet.
 *
 * @returns `true` when the file was created, `false` when it already existed.
 * @throws {NodeJS.ErrnoException} When the write fails for any other reason.
 */
async function writeExclusive(filePath: string, content: string) {
  try {
    await writeFile(filePath, content, { encoding: "utf-8", flag: "wx" })
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      return false
    }
    throw error
  }
}
