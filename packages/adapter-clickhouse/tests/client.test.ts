import { ClickHouseLogLevel, createClient } from "@clickhouse/client"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { createClickHouseClient } from "../src/client"
import type { ClickHouseConnectionConfig } from "../src/config"
import { ClickHouseValueError, parseClickHouseJson } from "../src/row-values"

vi.mock(import("@clickhouse/client"), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createClient: vi.fn<() => unknown>(() => ({ fake: true })),
  } as typeof actual
})

const PEM = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"

/** The subset of the createClient argument the tests inspect. */
interface CapturedOptions {
  url: URL
  username: string
  password: string
  application: string
  log: { level: number }
  request_timeout?: number
  max_open_connections?: number
  tls?: { ca_cert: Buffer }
  json: {
    parse: (text: string) => unknown
    stringify: unknown
  }
  clickhouse_settings: Record<string, unknown>
}

function config(
  overrides: Partial<ClickHouseConnectionConfig> = {}
): ClickHouseConnectionConfig {
  return {
    auth: { type: "basic", password: "secret-pw", username: "analyst" },
    host: "http://localhost",
    port: 8123,
    ...overrides,
  }
}

function lastOptions(): CapturedOptions {
  const [call] = vi.mocked(createClient).mock.calls.slice(-1)
  return call?.[0] as unknown as CapturedOptions
}

describe(createClickHouseClient, () => {
  beforeEach(() => {
    vi.mocked(createClient).mockClear()
  })

  it("returns the client created by createClient", () => {
    expect(createClickHouseClient(config())).toStrictEqual({ fake: true })
  })

  it("passes the URL with the port, without credentials", () => {
    createClickHouseClient(
      config({ host: "https://ch.example.test", port: 8443 })
    )
    const options = lastOptions()
    expect(options.url).toBeInstanceOf(URL)
    expect(options.url.href).toBe("https://ch.example.test:8443/")
    expect(options.url.href).not.toContain("secret-pw")
  })

  it("passes the credentials and the application name", () => {
    createClickHouseClient(config())
    const options = lastOptions()
    expect(options.username).toBe("analyst")
    expect(options.password).toBe("secret-pw")
    expect(options.application).toBe("lakeql")
  })

  it("turns the client logger off", () => {
    createClickHouseClient(config())
    expect(lastOptions().log).toStrictEqual({ level: ClickHouseLogLevel.OFF })
  })

  it("sets the result-shaping settings and no timeout settings by default", () => {
    createClickHouseClient(config())
    const options = lastOptions()
    expect(options.clickhouse_settings).toStrictEqual({
      date_time_output_format: "simple",
      join_use_nulls: 1,
      output_format_json_named_tuples_as_objects: 1,
      output_format_json_quote_64bit_integers: 0,
      output_format_json_quote_decimals: 0,
      prefer_column_name_to_alias: 1,
    })
    expect(options).not.toHaveProperty("request_timeout")
    expect(options).not.toHaveProperty("max_open_connections")
    expect(options).not.toHaveProperty("tls")
  })

  it("does not set the multipart or basic auth header options", () => {
    createClickHouseClient(config())
    const options = lastOptions()
    expect(options).not.toHaveProperty("use_multipart_params_auto")
    expect(options).not.toHaveProperty("set_basic_auth_header")
    expect(options.clickhouse_settings).not.toHaveProperty(
      "use_multipart_params_auto"
    )
  })

  it.each([
    [1000, 1],
    [1500, 2],
    [2000, 2],
    [1, 1],
  ])("maps timeout %s ms to max_execution_time %s s", (timeout, seconds) => {
    createClickHouseClient(config({ timeout }))
    const options = lastOptions()
    expect(options.request_timeout).toBe(timeout)
    expect(options.clickhouse_settings.max_execution_time).toBe(seconds)
  })

  it("passes maxOpenConnections", () => {
    createClickHouseClient(config({ maxOpenConnections: 7 }))
    expect(lastOptions().max_open_connections).toBe(7)
  })

  it("passes the CA certificate as a buffer", () => {
    createClickHouseClient(
      config({ host: "https://ch.example.test", tls: { caCert: PEM } })
    )
    const { tls } = lastOptions()
    expect(Buffer.isBuffer(tls?.ca_cert)).toBeTruthy()
    expect(tls?.ca_cert.toString()).toBe(PEM)
    expect(tls).not.toHaveProperty("cert")
    expect(tls).not.toHaveProperty("key")
  })

  it("passes no tls option for https without a caCert", () => {
    createClickHouseClient(config({ host: "https://ch.example.test" }))
    expect(lastOptions()).not.toHaveProperty("tls")
  })

  it("installs the safe-integer JSON parser", () => {
    createClickHouseClient(config())
    const { json } = lastOptions()
    expect(json.parse).toBe(parseClickHouseJson)
    expect(json.stringify).toBe(JSON.stringify)
    expect(json.parse('{"v":null}')).toStrictEqual({ v: null })
    expect(() => json.parse('{"v":18446744073709551615}')).toThrow(
      ClickHouseValueError
    )
  })
})
