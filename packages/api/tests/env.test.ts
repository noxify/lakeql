import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const SOURCES = {
  api: () => import("../src/env"),
  "app template": () => import("../../../templates/app/src/env"),
} as const
let source: keyof typeof SOURCES = "api"
async function load(vars: Record<string, string>) {
  for (const [key, value] of Object.entries(vars)) {
    vi.stubEnv(key, value)
  }
  const mod = await SOURCES[source]()
  return mod.env
}

async function authMock(vars: Record<string, string>) {
  const { AUTH_MOCK } = await load(vars)
  // JSON keeps the check strict: a raw string "false" would not match.
  return JSON.stringify(AUTH_MOCK)
}

async function apiPort(vars: Record<string, string>) {
  const { API_PORT } = await load(vars)
  return API_PORT
}

describe.each(Object.keys(SOURCES) as (keyof typeof SOURCES)[])(
  "env (%s)",
  (name) => {
    beforeEach(() => {
      source = name
      // Validation is skipped for CI and for the `test` lifecycle, so turn both
      // off to exercise the real schema.
      vi.stubEnv("CI", undefined)
      vi.stubEnv("npm_lifecycle_event", "env-test")
      vi.stubEnv("AUTH_MOCK", undefined)
      vi.stubEnv("API_PORT", undefined)
      vi.resetModules()
    })

    afterEach(() => {
      vi.unstubAllEnvs()
      vi.resetModules()
    })

    describe("AUTH_MOCK", () => {
      it("is false when unset", async () => {
        await expect(authMock({})).resolves.toBe("false")
      })

      it.each(["true", "TRUE", "True", " true ", "\ttrue\n"])(
        "is true for %j",
        async (value) => {
          await expect(authMock({ AUTH_MOCK: value })).resolves.toBe("true")
        }
      )

      it.each(["false", "FALSE", "False ", "0", "1", "no", "off", "yes", ""])(
        "is false for %j without a startup error",
        async (value) => {
          await expect(authMock({ AUTH_MOCK: value })).resolves.toBe("false")
        }
      )
    })

    describe("API_PORT", () => {
      it("defaults to 4000", async () => {
        await expect(apiPort({})).resolves.toBe(4000)
      })

      it.each([
        ["1", 1],
        ["8080", 8080],
        ["65535", 65_535],
      ])("accepts %j", async (value, expected) => {
        await expect(apiPort({ API_PORT: value })).resolves.toBe(expected)
      })

      it.each([
        "",
        "0",
        "-1",
        "65536",
        "70000",
        "1.5",
        "0x10",
        "1e3",
        " 8080 ",
        "+80",
        "abc",
      ])("is a startup error for %j", async (value) => {
        await expect(load({ API_PORT: value })).rejects.toThrow(
          "Invalid environment variables"
        )
      })
    })
  }
)
