import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"

import { validateEndpointDefinition } from "@lakeql/schema-generator/endpoint-schema"
import type { ValidationIssue } from "@lakeql/schema-generator/endpoint-schema"
import { createJiti } from "jiti"

import { CliError } from "@/errors"
import type { EndpointDefinitionFormat } from "@/pipeline/schema"

/** File extensions that are loaded as code (through `jiti`). */
const CODE_EXTENSIONS = new Set([".ts", ".mjs", ".js"])

/**
 * The outcome of loading a definition file: the raw exported value, or the
 * issues of an `EndpointDefinitionError` thrown while a code file loaded.
 */
export type LoadedEndpointDefinition =
  | { value: unknown; issues?: undefined }
  | { issues: ValidationIssue[] }

/**
 * Whether `error` is an `EndpointDefinitionError`, recognised by `name` and an
 * `issues` array. `instanceof` is unreliable here: a code file may resolve its
 * own copy of `@lakeql/endpoint`.
 */
function isEndpointDefinitionError(
  error: unknown
): error is { name: string; issues: ValidationIssue[] } {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { name?: unknown }).name === "EndpointDefinitionError" &&
    Array.isArray((error as { issues?: unknown }).issues)
  )
}

/** Whether `error` is a module-resolution failure that names `@lakeql/endpoint`. */
function isMissingEndpointPackage(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false
  }
  const { code, message } = error as { code?: unknown; message?: unknown }
  return (
    (code === "MODULE_NOT_FOUND" ||
      code === "ERR_MODULE_NOT_FOUND" ||
      (typeof message === "string" && /cannot find/iu.test(message))) &&
    typeof message === "string" &&
    message.includes("@lakeql/endpoint")
  )
}

async function loadJson(filePath: string): Promise<unknown> {
  let fileContent: string
  try {
    fileContent = await readFile(filePath, "utf-8")
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    throw new CliError(`Cannot read file: ${filePath}: ${message}`, {
      code: "ENDPOINT_FILE_READ_FAILED",
      cause: error,
    })
  }

  try {
    return JSON.parse(fileContent)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    throw new CliError(`Invalid JSON in ${filePath}: ${message}`, {
      code: "ENDPOINT_INVALID_JSON",
      cause: error,
    })
  }
}

async function loadCode(filePath: string): Promise<LoadedEndpointDefinition> {
  try {
    await readFile(filePath)
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    throw new CliError(`Cannot read file: ${filePath}: ${message}`, {
      code: "ENDPOINT_FILE_READ_FAILED",
      cause: error,
    })
  }

  let loaded: unknown
  try {
    const jiti = createJiti(filePath, {
      fsCache: false,
      moduleCache: false,
      tsconfigPaths: true,
    })
    loaded = await jiti.import(filePath)
  } catch (error: unknown) {
    if (isEndpointDefinitionError(error)) {
      return { issues: error.issues }
    }
    const message = error instanceof Error ? error.message : String(error)
    throw new CliError(`Failed to load ${filePath}: ${message}`, {
      code: "ENDPOINT_LOAD_FAILED",
      ...(isMissingEndpointPackage(error)
        ? {
            hint: 'Install the package that provides defineEndpoint, for example with "pnpm add @lakeql/endpoint".',
          }
        : {}),
      cause: error,
    })
  }

  if (typeof loaded !== "object" || loaded === null || !("default" in loaded)) {
    throw new CliError(`${filePath} has no default export.`, {
      code: "ENDPOINT_MISSING_DEFAULT_EXPORT",
      hint: "Export the definition with `export default defineEndpoint({ ... })`.",
    })
  }

  const value = (loaded as { default: unknown }).default
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CliError(
      `The default export of ${filePath} must be an endpoint definition object.`,
      {
        code: "ENDPOINT_INVALID_EXPORT",
        hint: "Export the result of `defineEndpoint({ ... })` or a plain definition object in JSON format.",
      }
    )
  }

  // A plain object is passed on unchanged and validated as JSON format.
  return { value }
}

/**
 * Loads an endpoint definition file without validating its content.
 *
 * `.ts`, `.mjs` and `.js` files are imported with `jiti` and their default
 * export is taken; any other file is parsed as JSON.
 *
 * @param filePath - Absolute path of the definition file.
 * @returns The raw value, or the issues of an `EndpointDefinitionError` that
 *   the code file threw while loading.
 * @throws {CliError} With `ENDPOINT_FILE_NOT_FOUND`, `ENDPOINT_FILE_READ_FAILED`,
 *   `ENDPOINT_INVALID_JSON`, `ENDPOINT_LOAD_FAILED`,
 *   `ENDPOINT_MISSING_DEFAULT_EXPORT` or `ENDPOINT_INVALID_EXPORT`.
 */
export async function loadEndpointDefinition(
  filePath: string
): Promise<LoadedEndpointDefinition> {
  if (!existsSync(filePath)) {
    throw new CliError(`File not found: ${filePath}`, {
      code: "ENDPOINT_FILE_NOT_FOUND",
    })
  }

  if (CODE_EXTENSIONS.has(path.extname(filePath))) {
    return loadCode(filePath)
  }
  return { value: await loadJson(filePath) }
}

/** The CLI error code for the kind of the first issue (D14). */
function codeForIssue(issue: ValidationIssue): string {
  switch (issue.kind) {
    case "version": {
      return "ENDPOINT_UNSUPPORTED_VERSION"
    }
    case "duplicate_field":
    case "duplicate_column": {
      return "ENDPOINT_DUPLICATE_FIELDS"
    }
    case "reserved_name": {
      return "ENDPOINT_RESERVED_NAME_COLLISION"
    }
    default: {
      return "ENDPOINT_VALIDATION_FAILED"
    }
  }
}

/** One detail line of an issue, in the format the command has always printed. */
export function formatIssueLine(issue: ValidationIssue): string {
  if (issue.kind === "duplicate_field") {
    const location = issue.level.length > 0 ? issue.level.join(".") : "root"
    return `  - Duplicate field "${issue.name}" at level: ${location}`
  }
  if (issue.kind === "duplicate_column") {
    const location = issue.level.length > 0 ? issue.level.join(".") : "root"
    return `  - Duplicate column "${issue.column}" at level: ${location}`
  }
  if (issue.kind === "reserved_name") {
    return `  - Field "${issue.name}" collides with a reserved auto-fill companion column "${issue.reservedName}". Rename the field.`
  }
  const issuePath = issue.path.length > 0 ? issue.path.join(".") : "root"
  return `  - ${issuePath}: ${issue.message}`
}

/**
 * Builds the error for a failed validation. The code comes from the kind of
 * the first issue; the details list every issue, grouped by kind in the order
 * the kinds first appear.
 *
 * @param issues - The validation issues, at least one.
 * @param filePath - The definition file, used in the message.
 * @returns A {@link CliError} ready to throw.
 */
export function createValidationError(
  issues: ValidationIssue[],
  filePath: string
): CliError {
  const [first] = issues
  if (first?.kind === "version") {
    // Keep the long-standing wording: it names the file after the version.
    const message = first.message.replace(
      " is not supported.",
      ` in ${filePath} is not supported.`
    )
    return new CliError(
      message === first.message ? `${message} (${filePath})` : message,
      { code: "ENDPOINT_UNSUPPORTED_VERSION" }
    )
  }

  const groups = new Map<string, string[]>()
  for (const issue of issues) {
    const lines = groups.get(issue.kind) ?? []
    lines.push(formatIssueLine(issue))
    groups.set(issue.kind, lines)
  }

  return new CliError(`Validation failed for ${filePath}.`, {
    code: first ? codeForIssue(first) : "ENDPOINT_VALIDATION_FAILED",
    details: [...groups.values()].map((lines) => lines.join("\n")),
  })
}

/**
 * Loads a definition file and validates it with the shared validator. Every
 * input form (`.json`, `.ts`, `.mjs`, `.js`) goes through the same validation.
 *
 * @param filePath - Absolute path of the definition file.
 * @returns The validated definition.
 * @throws {CliError} When loading or validation fails; the code follows D14.
 */
export async function readEndpointDefinition(
  filePath: string
): Promise<EndpointDefinitionFormat> {
  const loaded = await loadEndpointDefinition(filePath)
  if (loaded.issues) {
    throw createValidationError(loaded.issues, filePath)
  }

  const result = validateEndpointDefinition(loaded.value)
  if (!result.ok) {
    throw createValidationError(result.issues, filePath)
  }
  return result.definition
}
