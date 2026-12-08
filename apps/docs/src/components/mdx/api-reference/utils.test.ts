import fs from "node:fs"
import path from "node:path"

import { describe, expect, it, vi } from "vitest"

import { extractSeeLinks, resolvePackagePath } from "./utils"

// Pins the cwd-independence of the package-path resolver. `resolvePackagePath`
// must point at the real in-repo `packages/<file>.ts` no matter what the
// current working directory is — the CI `pnpm test` job runs from the repo
// root, where the old `process.cwd()`-relative resolution escaped the repo and
// made the api-reference helpers silently fall back. Asserting the resolved
// path exists on disk is the check that only passes when resolution is correct.
describe("package path resolution", () => {
  it("resolves to a real file under the repo packages directory from any cwd", () => {
    const resolved = resolvePackagePath("config/src/index")

    // Absolute, inside a `packages/` directory, and actually present on disk.
    expect(path.isAbsolute(resolved)).toBeTruthy()
    expect(resolved.replaceAll(path.sep, "/")).toContain(
      "/packages/config/src/index.ts"
    )
    expect(fs.existsSync(resolved)).toBeTruthy()
  })
})

describe(extractSeeLinks, () => {
  it("skips a plain @see URL that does not parse and warns with the tag text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const result = extractSeeLinks([
      { name: "see", text: "https://[" },
      { name: "see", text: "https://example.com/docs/page.html" },
    ])
    expect(result).toStrictEqual([
      { url: "https://example.com/docs/page.html", label: "page" },
    ])
    expect(warn).toHaveBeenCalledOnce()
    expect(String(warn.mock.calls[0]?.[0])).toContain("https://[")
    warn.mockRestore()
  })

  it("returns undefined when every @see URL is invalid", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(
      extractSeeLinks([{ name: "see", text: "https://[" }])
    ).toBeUndefined()
    warn.mockRestore()
  })
})
