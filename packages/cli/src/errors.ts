export interface CliErrorOptions {
  code?: string
  hint?: string
  details?: string[]
  exitCode?: number
  cause?: unknown
}

export class CliError extends Error {
  code?: string
  hint?: string
  details?: string[]
  exitCode: number

  constructor(message: string, options: CliErrorOptions = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined)
    this.name = "CliError"
    this.code = options.code
    this.hint = options.hint
    this.details = options.details
    this.exitCode = options.exitCode ?? 1
  }
}

export function createAbortError(message = "Aborted by user."): CliError {
  return new CliError(message, {
    code: "CLI_ABORTED",
    exitCode: 0,
  })
}

export function isPromptAbortError(error: unknown): boolean {
  // @topcli/prompts rejects with `AbortError("Prompt aborted")` when a prompt's
  // signal fires. Other errors named AbortError (for example a fetch timeout)
  // carry a different message and are real failures.
  return (
    error instanceof Error &&
    error.name === "AbortError" &&
    error.message === "Prompt aborted"
  )
}
export function createDataSourceConnectionError(
  action: string,
  context: string,
  cause: unknown
): CliError {
  // A CliError already carries a precise, user-facing message (e.g. an invalid
  // namePrefix). Re-wrapping it as a generic connection failure would mask the
  // root cause, so pass it through unchanged.
  if (cause instanceof CliError) {
    return cause
  }

  return new CliError(`Failed to ${action}.`, {
    code: "DATASOURCE_REQUEST_FAILED",
    hint: "Verify data source connection settings in lakeql.config and that the endpoint is reachable.",
    details: [`Context: ${context}`],
    cause,
  })
}
