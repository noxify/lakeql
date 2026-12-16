import { assert, property, string } from "fast-check"
import { describe, expect, it } from "vitest"

import {
  validateClickHouseConfig,
  validateClickHouseWriteConfig,
} from "../src/config"

const PEM = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----"

function config(overrides: Record<string, unknown> = {}): unknown {
  return {
    host: "http://localhost",
    port: 8123,
    auth: { type: "basic", username: "analyst", password: "secret-pw" },
    ...overrides,
  }
}

/** Error message of validating the value; empty when it is valid. */
function messageOf(value: unknown): string {
  try {
    validateClickHouseConfig(value)
  } catch (error) {
    return (error as Error).message
  }
  return ""
}

describe(validateClickHouseConfig, () => {
  it("accepts an http config", () => {
    expect(() => validateClickHouseConfig(config())).not.toThrow()
  })

  it("accepts an https config with a trailing slash, tls, timeout and pool size", () => {
    expect(() =>
      validateClickHouseConfig(
        config({
          host: "https://ch.example.test/",
          port: 8443,
          tls: { caCert: PEM },
          timeout: 1500,
          maxOpenConnections: 5,
        })
      )
    ).not.toThrow()
  })

  it("accepts https without tls", () => {
    expect(() =>
      validateClickHouseConfig(config({ host: "https://ch.example.test" }))
    ).not.toThrow()
  })

  it.each([null, undefined, "x", 1, []])(
    "rejects a non-object (%j)",
    (value) => {
      expect(() => validateClickHouseConfig(value)).toThrow("plain object")
    }
  )

  it.each(["host", "port", "auth"])("rejects a missing %s", (field) => {
    const value = config() as Record<string, unknown>
    const { [field]: _omitted, ...rest } = value
    expect(() => validateClickHouseConfig(rest)).toThrow(`"${field}"`)
  })

  it.each([0, 65_536, 1.5, -1, "8123", Number.NaN])(
    "rejects port %j",
    (port) => {
      expect(() => validateClickHouseConfig(config({ port }))).toThrow('"port"')
    }
  )

  it.each([
    "localhost",
    "ftp://localhost",
    "http://",
    "http://user:pw@localhost",
    "http://localhost/db",
    "http://localhost?x=1",
    "http://localhost/?x=1",
    "http://localhost#frag",
    "http://localhost/#frag",
  ])("rejects host %j", (host) => {
    expect(() => validateClickHouseConfig(config({ host }))).toThrow('"host"')
  })

  it.each([
    { type: "basic", username: "", password: "x" },
    { type: "basic", username: "x", password: "" },
    { type: "basic", username: "x" },
    { type: "basic", username: "x", password: "y", extra: 1 },
    { type: "bearer", token: "t" },
    { username: "x", password: "y" },
  ])("rejects auth %j", (auth) => {
    expect(() => validateClickHouseConfig(config({ auth }))).toThrow('"auth')
  })

  it("rejects a non-object auth", () => {
    expect(() => validateClickHouseConfig(config({ auth: "x" }))).toThrow(
      '"auth"'
    )
  })

  it("rejects tls on an http host", () => {
    expect(() =>
      validateClickHouseConfig(config({ tls: { caCert: PEM } }))
    ).toThrow("https://")
  })

  it.each([{ cert: PEM }, { key: PEM }, { caCert: PEM, cert: PEM, key: PEM }])(
    "rejects client certificates with a clear message (%j)",
    (tls) => {
      expect(() =>
        validateClickHouseConfig(
          config({ host: "https://ch.example.test", tls })
        )
      ).toThrow(/client certificates .* not supported.*only "tls.caCert"/u)
    }
  )

  it.each([
    { caCert: "" },
    { caCert: "not a pem" },
    { caCert: 1 },
    { caCert: `${PEM}${"A".repeat(64 * 1024)}` },
    { other: 1 },
  ])("rejects tls %j", (tls) => {
    expect(() =>
      validateClickHouseConfig(config({ host: "https://ch.example.test", tls }))
    ).toThrow('"tls')
  })

  it("rejects a non-object tls", () => {
    expect(() =>
      validateClickHouseConfig(
        config({ host: "https://ch.example.test", tls: "x" })
      )
    ).toThrow('"tls"')
  })

  it("rejects unknown fields and names them", () => {
    expect(() => validateClickHouseConfig(config({ tsl: {} }))).toThrow("tsl")
    expect(() => validateClickHouseConfig(config({ database: "x" }))).toThrow(
      "database"
    )
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, "10"])(
    "rejects timeout %j",
    (timeout) => {
      expect(() => validateClickHouseConfig(config({ timeout }))).toThrow(
        '"timeout"'
      )
    }
  )

  it.each([0, 1025, 1.5, "3"])("rejects maxOpenConnections %j", (value) => {
    expect(() =>
      validateClickHouseConfig(config({ maxOpenConnections: value }))
    ).toThrow('"maxOpenConnections"')
  })

  it("accepts the maxOpenConnections bounds", () => {
    expect(() =>
      validateClickHouseConfig(config({ maxOpenConnections: 1 }))
    ).not.toThrow()
    expect(() =>
      validateClickHouseConfig(config({ maxOpenConnections: 1024 }))
    ).not.toThrow()
  })

  it("never puts the password, certificate or host value into a message", () => {
    assert(
      property(string({ minLength: 8 }), (password) => {
        const marker = `pw-${password}`
        const attempts: unknown[] = [
          config({ auth: { type: "bearer", password: marker } }),
          config({
            auth: { type: "basic", username: "u", password: marker, x: 1 },
          }),
          config({ host: `http://u:${encodeURIComponent(marker)}@h` }),
          config({
            port: 0,
            auth: { type: "basic", username: "u", password: marker },
          }),
          config({ host: "https://h.example.test", tls: { caCert: marker } }),
        ]
        for (const attempt of attempts) {
          const message = messageOf(attempt)
          expect(message).not.toContain(marker)
          expect(message).not.toContain(encodeURIComponent(marker))
        }
      })
    )
  })
})

describe(validateClickHouseWriteConfig, () => {
  it.each([undefined, null, {}])("accepts %j", (value) => {
    expect(() => validateClickHouseWriteConfig(value)).not.toThrow()
  })

  it.each([{ strategy: "insert" }, { a: 1 }, "x", 1, []])(
    "rejects %j",
    (value) => {
      expect(() => validateClickHouseWriteConfig(value)).toThrow(
        "not supported"
      )
    }
  )
})
