import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Under CI, createEnv skips validation, so the resolver sees the raw string
// instead of the parsed boolean. The flag must still be read as true only for
// the trimmed, case-insensitive value "true".
const SOURCES = {
  api: () => import("../src/auth"),
  "app template": () => import("../../../templates/app/src/auth"),
} as const

describe.each(Object.keys(SOURCES) as (keyof typeof SOURCES)[])(
  "tokenResolver under CI (%s)",
  (name) => {
    beforeEach(() => {
      vi.stubEnv("CI", "true")
      vi.stubEnv("AUTH_MOCK_TOKEN", "ci-token")
      vi.resetModules()
    })
    afterEach(() => {
      vi.unstubAllEnvs()
      vi.resetModules()
    })

    async function resolve(authMock: string) {
      vi.stubEnv("AUTH_MOCK", authMock)
      const { tokenResolver: resolver } = await SOURCES[name]()
      return resolver(
        new Request("http://localhost/", {
          headers: { authorization: "ci-token" },
        })
      )
    }

    it.each(["false", " FALSE ", "0", "", "yes", "1"])(
      "rejects the mock token when AUTH_MOCK is %j",
      async (value) => {
        await expect(resolve(value)).resolves.toBeNull()
      }
    )

    it.each(["true", " TRUE ", "True"])(
      "accepts the mock token when AUTH_MOCK is %j",
      async (value) => {
        await expect(resolve(value)).resolves.toMatchObject({ idtyp: "user" })
      }
    )
  }
)
