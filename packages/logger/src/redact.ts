const REDACTED = "[REDACTED]"

/** Lower-cased names whose values are replaced, at any depth. */
const redactedNames = new Set([
  "access_token",
  "accesstoken",
  "api_key",
  "apikey",
  "authorization",
  "client_secret",
  "clientsecret",
  "connection_string",
  "connectionstring",
  "cookie",
  "credential",
  "credentials",
  "key",
  "passwd",
  "password",
  "private_key",
  "privatekey",
  "refresh_token",
  "refreshtoken",
  "secret",
  "set-cookie",
  "token",
  "username",
])

const isOpaque = (value: object) =>
  value instanceof Date ||
  value instanceof RegExp ||
  value instanceof Map ||
  value instanceof Set ||
  value instanceof ArrayBuffer ||
  ArrayBuffer.isView(value)

const walk = (value: unknown, seen: WeakMap<object, unknown>): unknown => {
  if (typeof value !== "object" || value === null || isOpaque(value)) {
    return value
  }
  if (seen.has(value)) {
    return seen.get(value)
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = []
    seen.set(value, copy)
    for (const item of value) {
      copy.push(walk(item, seen))
    }
    return copy
  }
  const copy = Object.create(
    Object.getPrototypeOf(value) as object | null
  ) as Record<string, unknown>
  seen.set(value, copy)
  Object.defineProperties(copy, Object.getOwnPropertyDescriptors(value))
  for (const name of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(copy, name)
    if (!descriptor || !("value" in descriptor) || !descriptor.writable) {
      continue
    }
    const child = (value as Record<string, unknown>)[name]
    const lower = name.toLowerCase()
    if (redactedNames.has(lower)) {
      copy[name] = REDACTED
    } else if (
      lower === "headers" &&
      typeof child === "object" &&
      child !== null &&
      !Array.isArray(child)
    ) {
      const headers: Record<string, unknown> = {}
      for (const headerName of Object.keys(child)) {
        headers[headerName] = REDACTED
      }
      copy[name] = headers
    } else {
      copy[name] = walk(child, seen)
    }
  }
  return copy
}

/**
 * Returns a copy of `value` in which every property whose name is in the
 * redaction list is replaced with `[REDACTED]`, at any depth and inside arrays.
 * Names match case-insensitively. The values of a `headers` object are all
 * replaced. The input is not modified and cycles are preserved.
 *
 * @template T - The type of the value to redact.
 * @param value - The value to redact.
 * @returns The redacted copy.
 */
export const redact = <T>(value: T): T => walk(value, new WeakMap()) as T

/**
 * Removes the `user:pass@` part and the query string and fragment from a URL
 * string. Host and path stay.
 *
 * @param url - The URL to clean.
 * @returns The URL without credentials and query.
 */
export const stripUrl = (url: string): string =>
  url.replace(/\/\/[^/?#]*@/u, "//").split(/[?#]/u)[0] ?? ""
