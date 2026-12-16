import { rejectControlChars } from "@lakeql/datasource"

import { isPlainObject } from "./sql-helpers"

/** Basic authentication using username and password. */
export interface ClickHouseBasicAuth {
  type: "basic"
  /** The authentication username. */
  username: string
  /** The authentication password. */
  password: string
}

/**
 * TLS options for an `https://` connection. Certificates are PEM text, not
 * file paths.
 */
export interface ClickHouseTlsConfig {
  /**
   * CA certificate (PEM text) used to verify the server certificate. Client
   * certificates (mutual TLS) are not supported.
   */
  caCert?: string
}

/**
 * Configuration for connecting to a ClickHouse server over HTTP(S).
 *
 * Notes for operators:
 *
 * - The connection user must not have `readonly=1`. The adapter sets query
 *   settings on every request, so ClickHouse Cloud read roles with
 *   `readonly=1` are not supported. Grant `SELECT` instead.
 * - `Decimal` values may be rounded to double precision.
 * - Integers beyond +/-2^53 fail with a clear error instead of losing
 *   precision.
 * - `DateTime64(6)` and `DateTime64(9)` are truncated to milliseconds, and
 *   fractions of a second compared against a second-precision `DateTime`
 *   are truncated.
 * - A request carries at most 998 query parameters, and a single value is at
 *   most 128 KiB (131072 bytes in UTF-8).
 * - TLS supports server verification through `tls.caCert` only, and
 *   authentication is basic auth only.
 * - This release is read only.
 */
export interface ClickHouseConnectionConfig {
  /**
   * Base URL without path, user info, query or fragment, for example
   * `"http://localhost"` or `"https://abc.example.cloud"`.
   */
  host: string
  /** HTTP(S) port; 8123 for a local server, 8443 for ClickHouse Cloud. */
  port: number
  /** Authentication credentials. */
  auth: ClickHouseBasicAuth
  /** TLS options; only allowed with an `https://` host. */
  tls?: ClickHouseTlsConfig
  /**
   * Time limit in milliseconds. Sets the client `request_timeout` and the
   * server `max_execution_time` (rounded up to whole seconds).
   */
  timeout?: number
  /** Maximum number of concurrent sockets; the client default applies when omitted. */
  maxOpenConnections?: number
}

/**
 * Write configuration of the ClickHouse adapter. The adapter is read only in
 * this release, so the configuration has no fields.
 */
export type ClickHouseWriteConfig = Record<string, never>

const CONFIG_FIELDS: ReadonlySet<string> = new Set([
  "host",
  "port",
  "auth",
  "tls",
  "timeout",
  "maxOpenConnections",
])

/** Upper bound for a CA certificate, in characters. */
const MAX_CA_CERT_LENGTH = 64 * 1024

function fail(message: string): never {
  throw new Error(`Invalid ClickHouse config: ${message}`)
}

function assertNonEmptyString(
  value: unknown,
  field: string
): asserts value is string {
  if (typeof value !== "string" || value === "") {
    fail(`"${field}" must be a non-empty string`)
  }
}

function assertHost(host: unknown): void {
  assertNonEmptyString(host, "host")
  if (!/^https?:\/\//u.test(host) || !URL.canParse(host)) {
    fail('"host" must be a valid URL starting with http:// or https://')
  }
  rejectControlChars(host, 'Invalid ClickHouse config: "host"')
  const url = new URL(host)
  if (url.username !== "" || url.password !== "") {
    fail('"host" must not contain user info')
  }
  if (url.pathname !== "/") {
    fail('"host" must not contain a path')
  }
  if (url.search !== "" || host.includes("?")) {
    fail('"host" must not contain a query string')
  }
  if (url.hash !== "" || host.includes("#")) {
    fail('"host" must not contain a fragment')
  }
}

function assertAuth(auth: unknown): void {
  if (!isPlainObject(auth)) {
    fail('"auth" must be a non-null plain object')
  }
  if (auth.type !== "basic") {
    fail('"auth.type" must be "basic", the only supported form')
  }
  assertNonEmptyString(auth.username, "auth.username")
  assertNonEmptyString(auth.password, "auth.password")
  const surplus = Object.keys(auth).filter(
    (key) => key !== "type" && key !== "username" && key !== "password"
  )
  if (surplus.length > 0) {
    fail(
      '"auth" contains unexpected fields; basic auth allows only type, username, password'
    )
  }
}

function assertTls(tls: unknown, host: string): void {
  if (!isPlainObject(tls)) {
    fail('"tls" must be a non-null plain object')
  }
  if (!host.startsWith("https://")) {
    fail('"tls" is only allowed when "host" starts with https://')
  }
  if ("cert" in tls || "key" in tls) {
    fail(
      '"tls.cert" and "tls.key" are not supported: client certificates (mutual TLS) are not supported, only "tls.caCert" is'
    )
  }
  const surplus = Object.keys(tls).filter((key) => key !== "caCert")
  if (surplus.length > 0) {
    fail(
      `"tls" contains unexpected fields: ${surplus.join(", ")}; only "caCert" is supported`
    )
  }
  const { caCert } = tls
  if (
    caCert !== undefined &&
    (typeof caCert !== "string" ||
      !caCert.includes("-----BEGIN") ||
      caCert.length > MAX_CA_CERT_LENGTH)
  ) {
    fail(
      '"tls.caCert" must be PEM text containing a -----BEGIN marker, at most 64 KiB'
    )
  }
}

/**
 * Assertion-style validator for {@link ClickHouseConnectionConfig}.
 *
 * Throws a plain `Error` synchronously when the input is invalid. Messages
 * identify the offending field by name and never include passwords,
 * certificates, or URL values. The same rules apply at the `defineConfig()`
 * boundary and when the data source is created.
 *
 * @param config - The unknown value to validate.
 * @throws {Error} When the input is not a valid `ClickHouseConnectionConfig`.
 */
export function validateClickHouseConfig(
  config: unknown
): asserts config is ClickHouseConnectionConfig {
  if (!isPlainObject(config)) {
    fail("expected a non-null plain object")
  }
  const unknownFields = Object.keys(config).filter(
    (key) => !CONFIG_FIELDS.has(key)
  )
  if (unknownFields.length > 0) {
    fail(`unknown field(s): ${unknownFields.join(", ")}`)
  }
  assertHost(config.host)
  const { host, port, timeout, maxOpenConnections } = config
  if (
    typeof port !== "number" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    fail('"port" must be an integer in the range 1-65535')
  }
  assertAuth(config.auth)
  if (config.tls !== undefined) {
    assertTls(config.tls, host as string)
  }
  if (
    timeout !== undefined &&
    (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0)
  ) {
    fail('"timeout" must be a finite positive number')
  }
  if (
    maxOpenConnections !== undefined &&
    (typeof maxOpenConnections !== "number" ||
      !Number.isInteger(maxOpenConnections) ||
      maxOpenConnections < 1 ||
      maxOpenConnections > 1024)
  ) {
    fail('"maxOpenConnections" must be an integer in the range 1-1024')
  }
}

/**
 * Assertion-style validator for {@link ClickHouseWriteConfig}.
 *
 * `undefined`, `null` and an empty object are accepted. Any other content is
 * rejected until the write path exists.
 *
 * @param value - The unknown write configuration.
 * @throws {Error} When the value has any content.
 */
export function validateClickHouseWriteConfig(
  value: unknown
): asserts value is ClickHouseWriteConfig {
  if (value === undefined || value === null) {
    return
  }
  if (!isPlainObject(value) || Object.keys(value).length > 0) {
    throw new Error(
      "Invalid ClickHouse writeConfig: writing is not supported in this release; remove the option"
    )
  }
}
