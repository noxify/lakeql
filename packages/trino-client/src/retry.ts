import { TrinoCancellationError, TrinoClientError } from "./errors"

/**
 * Configuration for automatic retry behavior.
 */
export interface RetryConfig {
  /**
   * Maximum number of retry attempts.
   * @default 3
   */
  maxRetries?: number
  /**
   * Initial delay between retries in ms.
   * @default 1000
   */
  initialDelay?: number
  /**
   * Maximum delay between retries in ms.
   * @default 30000
   */
  maxDelay?: number
  /**
   * Multiplier for exponential backoff.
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

/** HTTP status codes retried by default. */
const RETRYABLE_STATUS_CODES: readonly number[] = [429, 500, 502, 503, 504]
/**
 * Status codes retried for the initial `POST /v1/statement`. A 5xx other than
 * 503 can follow a statement the coordinator already accepted, so retrying it
 * could run an `INSERT` twice.
 */
export const POST_RETRYABLE_STATUS_CODES: readonly number[] = [429, 503]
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
    throw new TrinoClientError(
      `Invalid retry config: maxRetries must be a non-negative integer, got ${maxRetries}`
    )
  }
  if (!Number.isFinite(initialDelay) || initialDelay < 0) {
    throw new TrinoClientError(
      `Invalid retry config: initialDelay must be a non-negative number, got ${initialDelay}`
    )
  }
  if (Number.isNaN(maxDelay) || maxDelay < 0) {
    throw new TrinoClientError(
      `Invalid retry config: maxDelay must be a non-negative number, got ${maxDelay}`
    )
  }
  if (initialDelay > maxDelay) {
    throw new TrinoClientError(
      `Invalid retry config: initialDelay (${initialDelay}) must not exceed maxDelay (${maxDelay})`
    )
  }
  return resolved
}

/**
 * Executes a function with automatic retry on retryable failures.
 *
 * @template T - The resolved value type of the wrapped function.
 * @param fn - The operation to execute; invoked once per attempt.
 * @param config - Optional retry tuning; undefined fields use the defaults.
 * @param retryableStatusCodes - HTTP status codes that trigger a retry.
 * Defaults to 429, 500, 502, 503 and 504.
 * @returns The value resolved by `fn` on the first successful attempt.
 * @throws {TrinoClientError} If a config value is invalid; `fn` is not called.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  config: RetryConfig = {},
  retryableStatusCodes: readonly number[] = RETRYABLE_STATUS_CODES
): Promise<T> {
  const resolved = resolveRetryConfig(config)
  let lastError: Error | undefined
  let delay = resolved.initialDelay

  for (let attempt = 0; attempt <= resolved.maxRetries; attempt += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      return await fn()
    } catch (error) {
      lastError = error as Error

      if (!isRetryable(error, retryableStatusCodes)) {
        throw error
      }

      if (attempt === resolved.maxRetries) {
        throw error
      }

      // eslint-disable-next-line no-await-in-loop
      await sleep(delay)
      delay = Math.min(delay * resolved.backoffMultiplier, resolved.maxDelay)
    }
  }

  // Unreachable — the loop always returns or throws
  throw lastError ?? new Error("Retry failed")
}

function isRetryable(
  error: unknown,
  retryableStatusCodes: readonly number[]
): boolean {
  // Never retry cancellations
  if (error instanceof TrinoCancellationError) {
    return false
  }

  // Never retry abort errors (DOMException with name "AbortError")
  if (error instanceof DOMException && error.name === "AbortError") {
    return false
  }

  // Retry on specific HTTP status codes
  if (error instanceof TrinoClientError && error.statusCode) {
    return retryableStatusCodes.includes(error.statusCode)
  }

  // Retry on network errors (fetch throws TypeError on network failure)
  if (error instanceof TypeError) {
    return true
  }

  return false
}

function sleep(ms: number): Promise<void> {
  // eslint-disable-next-line promise/avoid-new
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}
