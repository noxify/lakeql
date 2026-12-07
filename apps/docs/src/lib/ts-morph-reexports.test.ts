import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterAll, describe, expect, it } from "vitest"

import { resolvePackagePath } from "@/components/mdx/api-reference/utils"

import { resolveFileExports } from "./ts-morph-analysis"

const root = fs.mkdtempSync(path.join(os.tmpdir(), "docs-reexports-"))

/** Writes fixture files (relative path to content) and returns the entry path. */
function fixture(name: string, files: Record<string, string>): string {
  const dir = path.join(root, name)

  for (const [file, content] of Object.entries(files)) {
    const target = path.join(dir, file)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, content)
  }

  return path.join(dir, "index.ts")
}

async function names(entry: string): Promise<string[]> {
  const exports = await resolveFileExports(entry)

  return exports.map((e) => e.name).toSorted()
}

describe("resolveFileExports re-exports", () => {
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it("resolves `export *` through the module", async () => {
    const entry = fixture("star", {
      "index.ts": `export * from "./a"\nexport const local = 1\n`,
      "a.ts": `export interface A { x: string }\nexport function fa(): void {}\n`,
    })

    await expect(names(entry)).resolves.toStrictEqual(["A", "fa", "local"])
  })

  it("resolves `export *` through a chain of barrels", async () => {
    const entry = fixture("chain", {
      "index.ts": `export * from "./mid"\n`,
      "mid.ts": `export * from "./leaf"\nexport type M = string\n`,
      "leaf.ts": `export interface Leaf { y: number }\n`,
    })

    await expect(names(entry)).resolves.toStrictEqual(["Leaf", "M"])
  })

  it("resolves a named type re-exported from another package", async () => {
    const entry = fixture("pkg", {
      "index.ts": `export type { Remote } from "other-pkg"\n`,
      "node_modules/other-pkg/package.json": `{"name":"other-pkg","types":"./index.d.ts"}`,
      "node_modules/other-pkg/index.d.ts": `export interface Remote { z: boolean }\n`,
    })

    await expect(names(entry)).resolves.toStrictEqual(["Remote"])
  })

  it("resolves `export *` from another package", async () => {
    const entry = fixture("pkgstar", {
      "index.ts": `export * from "other-pkg"\n`,
      "node_modules/other-pkg/package.json": `{"name":"other-pkg","types":"./index.d.ts"}`,
      "node_modules/other-pkg/index.d.ts": `export interface Remote { z: boolean }\nexport declare function rf(): void\n`,
    })

    await expect(names(entry)).resolves.toStrictEqual(["Remote", "rf"])
  })

  it("lists real package re-exports that were omitted", async () => {
    const endpoint = await names(resolvePackagePath("endpoint/src/index"))
    const storage = await names(resolvePackagePath("storage/src/index"))

    expect(endpoint).toContain("EndpointFieldNode")
    expect(storage).toContain("LoadStrategy")
  })

  it("fails with the file and export name when a module does not resolve", async () => {
    const entry = fixture("unresolved", {
      "index.ts": `export type { Ghost } from "missing-pkg"\n`,
    })

    await expect(resolveFileExports(entry)).rejects.toThrow(
      /missing-pkg.*Ghost|Ghost.*missing-pkg/u
    )
  })

  it("fails for `export * from` a module that does not resolve", async () => {
    const entry = fixture("unresolved-star", {
      "index.ts": `export * from "missing-pkg"\n`,
    })

    await expect(resolveFileExports(entry)).rejects.toThrow(/missing-pkg/u)
  })

  it("fails for `export * as ns` instead of omitting it", async () => {
    const entry = fixture("ns", {
      "index.ts": `export * as ns from "./a"\n`,
      "a.ts": `export const a = 1\n`,
    })

    await expect(resolveFileExports(entry)).rejects.toThrow(/ns/u)
  })

  it("fails when a named re-export cannot be resolved to a declaration", async () => {
    const entry = fixture("nodecl", {
      "index.ts": `export { Nope } from "./a"\n`,
      "a.ts": `export const other = 1\n`,
    })

    await expect(resolveFileExports(entry)).rejects.toThrow(/Nope/u)
  })
})
