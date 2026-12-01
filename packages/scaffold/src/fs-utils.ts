/**
 * File helpers that avoid check-then-act races: read directly and handle
 * `ENOENT`, and replace files atomically.
 *
 * @module
 */

import { randomUUID } from "node:crypto"
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

/** Whether an error is a Node file-system error with the given `code`. */
export function hasErrorCode(error: unknown, code: string): boolean {
  return (
    error instanceof Error && (error as NodeJS.ErrnoException).code === code
  )
}

/**
 * Reads a UTF-8 file, or returns `undefined` when it does not exist. Reading
 * directly and handling `ENOENT` avoids a separate existence check that could
 * race with the read.
 */
export function readFileIfExists(filePath: string): string | undefined {
  try {
    return readFileSync(filePath, "utf-8")
  } catch (error) {
    if (hasErrorCode(error, "ENOENT")) {
      return undefined
    }
    throw error
  }
}

/**
 * Replaces a file's content atomically: the content goes to a temporary file
 * in the same directory, which is then renamed over the target. A reader sees
 * either the old or the new file, never a partly written one.
 */
export function writeFileAtomic(filePath: string, content: string): void {
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${randomUUID()}.tmp`
  )
  try {
    writeFileSync(tempPath, content, "utf-8")
    renameSync(tempPath, filePath)
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  }
}
