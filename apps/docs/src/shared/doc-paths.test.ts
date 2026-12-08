import { describe, expect, it, vi } from "vitest"

vi.mock(import("@/collection-helpers"), () => ({
  staticRoutes: () =>
    Promise.resolve([
      ["docs", "lakeql"],
      ["docs", "guides", "docs", "setup"],
      ["docs", "guides", "setup"],
      ["docs", "docs"],
    ]),
}))

const { getNormalizedDocPaths } = await import("./doc-paths")

describe(getNormalizedDocPaths, () => {
  it("strips only a leading docs segment", async () => {
    await expect(getNormalizedDocPaths()).resolves.toStrictEqual([
      ["lakeql"],
      ["guides", "docs", "setup"],
      ["guides", "setup"],
      ["docs"],
    ])
  })
})
