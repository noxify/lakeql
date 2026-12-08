/**
 * File helpers that avoid check-then-act races: read directly and handle
 * `ENOENT`, and replace files atomically.
 *
 * @module
 */

import { randomUUID } from "node:crypto"
import {
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import path from "node:path"

/**
 * Throws when `relativePath` is absolute or resolves outside `rootDir`.
 *
 * The check is lexical: it does not follow symlinks.
 */
export function assertInsideDir(rootDir: string, relativePath: string): void {
  const relative = path.relative(rootDir, path.resolve(rootDir, relativePath))
  if (
    path.isAbsolute(relativePath) ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `File path ${JSON.stringify(relativePath)} is outside the project directory; use a relative path inside it.`
    )
  }
}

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
 * either the old or the new file, never a partly written one. A symlink at
 * `filePath` is followed: the link stays and its target receives the content.
 */
export function writeFileAtomic(filePath: string, content: string): void {
  let resolvedPath = filePath
  try {
    resolvedPath = realpathSync(filePath)
  } catch (error) {
    if (!hasErrorCode(error, "ENOENT")) {
      throw error
    }
  }
  const tempPath = path.join(
    path.dirname(resolvedPath),
    `.${path.basename(resolvedPath)}.${randomUUID()}.tmp`
  )
  try {
    writeFileSync(tempPath, content, "utf-8")
    renameSync(tempPath, resolvedPath)
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  }
}
