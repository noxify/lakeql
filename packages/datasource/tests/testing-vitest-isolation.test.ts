import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

const SRC_DIR = path.join(import.meta.dirname, "..", "src")
const CONFORMANCE_DIR = path.join(SRC_DIR, "testing", "conformance")
const PKG_JSON_PATH = path.join(import.meta.dirname, "..", "package.json")
function collectTsFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry)
    if (statSync(full).isDirectory()) {
      files.push(...collectTsFiles(full))
    } else if (entry.endsWith(".ts") || entry.endsWith(".mts")) {
      files.push(full)
    }
  }
  return files
}
const VITEST_IMPORT_RE = /(?:from|import)\s*\(?\s*["']vitest(?:\/[^"']*)?["']/u
describe("vitest isolation", () => {
  it("only the conformance entry imports vitest", () => {
    const violations = collectTsFiles(SRC_DIR)
      .filter((file) => !file.startsWith(`${CONFORMANCE_DIR}${path.sep}`))
      .filter((file) => VITEST_IMPORT_RE.test(readFileSync(file, "utf-8")))
      .map((file) => path.relative(SRC_DIR, file))
    expect(violations).toStrictEqual([])
  })

  it("the conformance entry imports vitest", () => {
    const content = readFileSync(
      path.join(CONFORMANCE_DIR, "index.ts"),
      "utf-8"
    )
    expect(VITEST_IMPORT_RE.test(content)).toBeTruthy()
  })

  it("lists vitest as an optional peer dependency", () => {
    const pkg = JSON.parse(readFileSync(PKG_JSON_PATH, "utf-8")) as {
      peerDependencies?: Record<string, string>
      peerDependenciesMeta?: Record<string, { optional?: boolean }>
    }
    expect(pkg.peerDependencies?.vitest).toBeTypeOf("string")
    expect(pkg.peerDependenciesMeta?.vitest?.optional).toBeTruthy()
  })
})
