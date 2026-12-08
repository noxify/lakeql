/**
 * Materializer — writes generated files to disk.
 * Supports idempotent writes (only writes if content changed)
 * and a dry-run mode for CI preview.
 */

import { mkdirSync } from "node:fs"
import path from "node:path"

import {
  generateEnvExample,
  generateEnvTs,
  generateLakeqlConfig,
} from "./builders"
import { assertInsideDir, readFileIfExists, writeFileAtomic } from "./fs-utils"
import type { Plan } from "./ops"

export type WriteMode = "write" | "dry-run"

/**
 * Write a file only if its content has changed.
 * In dry-run mode, logs what would be written without touching disk.
 */
function writeIfChanged(
  filePath: string,
  content: string,
  mode: WriteMode
): void {
  const prev = readFileIfExists(filePath) ?? ""

  if (prev === content) {
    return
  }

  if (mode === "dry-run") {
    // eslint-disable-next-line no-console
    console.log(`  ~ would write: ${path.relative(process.cwd(), filePath)}`)
    return
  }

  mkdirSync(path.dirname(filePath), { recursive: true })
  writeFileAtomic(filePath, content)
}

/**
 * Materialize all generated files from a Plan into the target directory.
 *
 * @throws {Error} When a plan file path is absolute or resolves outside
 * `targetDir`; nothing is written in that case.
 */
export function materializeFiles(
  targetDir: string,
  plan: Plan,
  mode: WriteMode = "write"
): void {
  for (const filePath of Object.keys(plan.files)) {
    assertInsideDir(targetDir, filePath)
  }
  writeIfChanged(
    path.join(targetDir, ".env.example"),
    generateEnvExample(plan),
    mode
  )

  writeIfChanged(
    path.join(targetDir, "src", "env.ts"),
    generateEnvTs(plan),
    mode
  )

  writeIfChanged(
    path.join(targetDir, "lakeql.config.ts"),
    generateLakeqlConfig(plan),
    mode
  )

  // Write additional files from the plan
  for (const [filePath, content] of Object.entries(plan.files)) {
    writeIfChanged(path.join(targetDir, filePath), content, mode)
  }
}
