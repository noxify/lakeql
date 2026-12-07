/**
 * Automatic retry with exponential backoff for transient Fabric failures.
 *
 * @module
 */

import {
  FabricCancellationError,
  FabricClientError,
  FabricQueryError,
} from "./errors"

/**
 * Configuration for automatic retry behavior.
 */
export interface RetryConfig {
  /**
   * Maximum number of retry attempts (in addition to the initial call).
   *
   * @default 3
   */
  maxRetries?: number
  /**
   * Initial delay between retries in milliseconds.
   *
   * @default 1000
   */
  initialDelay?: number
  /**
   * Maximum delay between retries in milliseconds.
   *
   * @default 30000
   */
  maxDelay?: number
  /**
   * Multiplier applied to the delay after each attempt (exponential backoff).
   *
   * @default 2
   */
  backoffMultiplier?: number
}

const DEFAULT_RETRY_CONFIG: Required<RetryConfig> = {
  maxRetries: 3,
  initialDelay: 1000,
  maxDelay: 30_000,
  backoffMultiplier: 2,
}

/**
 * Transient TDS error numbers reported by SQL Server / Microsoft Fabric.
 *
 * - `4060`: cannot open the requested database
 * - `40197`: the service encountered an error processing the request
 * - `40501`: the service is currently busy
 * - `40613`: the database is not currently available
 * - `49918`: not enough resources to process the request
 * - `49919`: cannot process request, too many operations in progress
 * - `49920`: cannot process request, too many requests
 */
const TRANSIENT_ERROR_NUMBERS = new Set([
  4060, 40_197, 40_501, 40_613, 49_918, 49_919, 49_920,
])

/**
 * Merges the config over the defaults (undefined fields keep the default) and
 * rejects values that would skip the call or produce invalid sleeps.
 */
function resolveRetryConfig(config: RetryConfig): Required<RetryConfig> {
  const resolved = { ...DEFAULT_RETRY_CONFIG }
  for (const key of Object.keys(
    DEFAULT_RETRY_CONFIG
  ) as (keyof RetryConfig)[]) {
    const value = config[key]
    if (value !== undefined) {
      resolved[key] = value
    }
  }
  const { maxRetries, initialDelay, maxDelay } = resolved
  if (!Number.isInteger(maxRetries) || maxRetries < 0) {
    throw new FabricClientError(
      `Invalid retry config: maxRetries must be a non-negative integer, got ${maxRetries}`
    )
  }
  if (!Number.isFinite(initialDelay) || initialDelay < 0) {
    throw new FabricClientError(
      `Invalid retry config: initialDelay must be a non-negative number, got ${initialDelay}`
    )
  }
  if (Number.isNaN(maxDelay) || maxDelay < 0) {
    throw new FabricClientError(
      `Invalid retry config: maxDelay must be a non-negative number, got ${maxDelay}`
    )
  }
  if (initialDelay > maxDelay) {
    throw new FabricClientError(
      `Invalid retry config: initialDelay (${initialDelay}) must not exceed maxDelay (${maxDelay})`
    )
  }
  return resolved
}

/**
 * Executes an async function, retrying it on transient failures with
 * exponential backoff.
 *
 * Cancellations ({@link FabricCancellationError} and `AbortError`) are never
 * retried. Non-transient errors are re-thrown immediately.
 *
 * @template T - The resolved value type of the wrapped function.
 * @param fn - The operation to execute; invoked once per attempt.
 * @param config - Optional retry tuning; unset fields use the defaults.
 * @returns The value resolved by `fn` on the first successful attempt.
 * @throws {FabricClientError} If a config value is invalid; `fn` is not
 *   called.
 * @throws {Error} The last error encountered when all attempts fail or the
 *   error is not retryable.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  config: RetryConfig = {}
): Promise<T> {
  const resolved = resolveRetryConfig(config)
  let lastError: unknown
  let delay = resolved.initialDelay

  for (let attempt = 0; attempt <= resolved.maxRetries; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await fn()
    } catch (error) {
      lastError = error
      if (!isRetryable(error) || attempt === resolved.maxRetries) {
        throw error
      }
      // eslint-disable-next-line no-await-in-loop
      await sleep(delay)
      delay = Math.min(delay * resolved.backoffMultiplier, resolved.maxDelay)
    }
  }

  // Unreachable — the loop always returns or throws.
  throw lastError instanceof Error ? lastError : new Error("Retry failed")
}

/**
 * Determines whether an error represents a transient, retryable condition.
 *
 * @param error - The error thrown by the wrapped operation.
 * @returns `true` if the operation is worth retrying.
 */
function isRetryable(error: unknown): boolean {
  if (error instanceof FabricCancellationError) {
    return false
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return false
  }
  if (
    error instanceof FabricQueryError &&
    TRANSIENT_ERROR_NUMBERS.has(error.errorNumber)
  ) {
    return true
  }
  if (error instanceof FabricClientError && error.statusCode !== undefined) {
    return [429, 500, 502, 503, 504].includes(error.statusCode)
  }
  // Network failures are recognised by their error code (on the error or down
  // its cause and originalError chain), never by message text: a server error can echo client input.
  if (error instanceof FabricQueryError) {
    return false
  }
  return hasNetworkCode(error)
}

const NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
])

const MAX_CAUSE_DEPTH = 5

/**
 * Looks for a network error code on the error and down its `cause` and
 * `originalError` chain (mssql keeps the driver error in `originalError`, the
 * driver keeps the socket error in `cause`). The walk is bounded.
 */
function hasNetworkCode(error: unknown, depth = 0): boolean {
  if (typeof error !== "object" || error === null || depth > MAX_CAUSE_DEPTH) {
    return false
  }
  if (
    "code" in error &&
    typeof error.code === "string" &&
    NETWORK_ERROR_CODES.has(error.code)
  ) {
    return true
  }
  return (
    ("cause" in error && hasNetworkCode(error.cause, depth + 1)) ||
    ("originalError" in error && hasNetworkCode(error.originalError, depth + 1))
  )
}

function sleep(ms: number): Promise<void> {
  // eslint-disable-next-line promise/avoid-new
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}
