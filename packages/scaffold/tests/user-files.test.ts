import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyFeature, InvalidProjectError } from "../src/apply-feature"
import { generateEnvExample, generateEnvTs } from "../src/builders"
import { materializeFiles } from "../src/materialize"
import type { Op } from "../src/ops"
import { buildPlan } from "../src/ops"

function apply(ops: Op[], projectDir: string) {
  return applyFeature({ ops, nextSteps: [] }, { projectDir })
}

describe("user files and output order", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "scaffold-user-"))
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  const read = (file: string) => readFileSync(path.join(dir, file), "utf-8")
  const write = (file: string, content: string) =>
    writeFileSync(path.join(dir, file), content, "utf-8")

  describe("generateEnvExample output", () => {
    it("emits a key the plan owns once, with the plan's value", () => {
      const plan = buildPlan([
        { type: "addEnvVars", vars: { API_PORT: "1" } },
        { type: "addEnvSchema", schema: { API_PORT: "string()" } },
      ])
      const lines = generateEnvExample(plan)
        .split("\n")
        .filter((l) => l.startsWith("API_PORT"))
      expect(lines).toStrictEqual(["API_PORT=1"])
      expect(generateEnvExample(plan)).toContain('API_LOGGER="warn"')
      expect(
        generateEnvTs(plan)
          .split("\n")
          .filter((l) => l.includes("API_PORT"))
      ).toHaveLength(1)
    })
  })

  describe("order", () => {
    it("sorts by code unit, not by locale", () => {
      const plan = buildPlan([
        {
          type: "addEnvVars",
          vars: { B: "1", a: "1", _X: "1", z: "1", Z: "1" },
        },
      ])
      const keys = generateEnvExample(plan)
        .split("\n")
        .filter((l) => l.includes("=") && !l.startsWith("API"))
        .map((l) => l.split("=")[0])
      expect(keys).toStrictEqual(["B", "Z", "_X", "a", "z"])
    })

    it("sorts package.json dependencies by code unit", () => {
      write("package.json", '{"dependencies":{"b":"1","B":"1"}}')
      apply([{ type: "addDeps", deps: { a: "1", _c: "1" } }], dir)
      const deps = JSON.parse(read("package.json")).dependencies
      expect(Object.keys(deps)).toStrictEqual(["B", "_c", "a", "b"])
    })
  })

  describe("existing env keys", () => {
    it.each([["export K=1\n"], ['"K"=1\n'], ["'K'=1\n"], ["export  K = 1\n"]])(
      "recognizes %j as present",
      (existing) => {
        write("package.json", "{}")
        write(".env.example", existing)
        const r = apply(
          [{ type: "addEnvVars", group: "G", vars: { K: "2" } }],
          dir
        )
        expect(r.applied).toStrictEqual([])
      }
    )

    it("keeps keys case-sensitive", () => {
      write("package.json", "{}")
      write(".env.example", "k=1\n")
      const r = apply(
        [{ type: "addEnvVars", group: "G", vars: { K: "2" } }],
        dir
      )
      expect(r.applied).toStrictEqual(["appended env K to .env.example"])
    })
  })

  describe("odd package.json", () => {
    it("handles a BOM and keeps it", () => {
      write("package.json", '\uFEFF{"name":"p"}')
      apply([{ type: "addDeps", deps: { a: "1" } }], dir)
      expect(
        JSON.parse(read("package.json").slice(1)).dependencies
      ).toStrictEqual({ a: "1" })
    })

    it.each([
      ["null", "null"],
      ["an array", "[]"],
      ["empty", ""],
      ["a string dependencies", '{"dependencies":"abc"}'],
    ])(
      "reports %s as an invalid project and leaves the file",
      (_n, content) => {
        write("package.json", content)
        expect(() =>
          apply([{ type: "addDeps", deps: { a: "1" } }], dir)
        ).toThrow(InvalidProjectError)
        expect(read("package.json")).toBe(content)
      }
    )

    it.each([
      ["4 spaces", "    "],
      ["a tab", "\t"],
      ["2 spaces", "  "],
    ])("keeps the file's indentation (%s)", (_n, indent) => {
      write(
        "package.json",
        `${JSON.stringify({ name: "p", dependencies: { z: "1" } }, null, indent)}\n`
      )
      apply([{ type: "addDeps", deps: { a: "1" } }], dir)
      expect(read("package.json")).toBe(
        `${JSON.stringify({ name: "p", dependencies: { a: "1", z: "1" } }, null, indent)}\n`
      )
    })
  })

  describe("materializeFiles output", () => {
    it("creates missing parent directories", () => {
      materializeFiles(
        dir,
        buildPlan([{ type: "addFile", path: "src/a/b.ts", content: "x" }])
      )
      expect(read("src/a/b.ts")).toBe("x")
      expect(read("src/env.ts")).toContain("createEnv")
    })
  })
})
