import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { applyFeature } from "../src/apply-feature"
import { materializeFiles } from "../src/materialize"
import { buildPlan, createPlan } from "../src/ops"

describe("file paths stay inside the project directory", () => {
  let base: string
  let projectDir: string
  beforeEach(() => {
    base = mkdtempSync(path.join(tmpdir(), "scaffold-paths-"))
    projectDir = path.join(base, "project")
    mkdirSync(projectDir)
    writeFileSync(path.join(projectDir, "package.json"), "{}\n", "utf-8")
  })
  afterEach(() => {
    rmSync(base, { recursive: true, force: true })
  })
  const outside = () => path.join(base, "escaped.txt")

  it.each(["write", "dry-run"] as const)(
    "applyFeature rejects a parent-relative addFile path (%s)",
    (mode) => {
      expect(() =>
        applyFeature(
          {
            ops: [{ type: "addFile", path: "../escaped.txt", content: "x" }],
            nextSteps: [],
          },
          { projectDir, mode }
        )
      ).toThrow(/outside/u)
      expect(existsSync(outside())).toBeFalsy()
    }
  )

  it("applyFeature rejects an absolute addFile path", () => {
    expect(() =>
      applyFeature(
        {
          ops: [{ type: "addFile", path: outside(), content: "x" }],
          nextSteps: [],
        },
        { projectDir }
      )
    ).toThrow(/outside/u)
    expect(existsSync(outside())).toBeFalsy()
  })

  it("applyFeature still creates nested files inside the project", () => {
    const out = applyFeature(
      {
        ops: [{ type: "addFile", path: "src/a/../b.ts", content: "x" }],
        nextSteps: [],
      },
      { projectDir }
    )
    expect(out.applied).toStrictEqual(["created src/a/../b.ts"])
    expect(existsSync(path.join(projectDir, "src", "b.ts"))).toBeTruthy()
  })

  it.each(["../escaped.txt", "/tmp/lakeql-escaped.txt"])(
    "materializeFiles rejects the plan file path %s",
    (filePath) => {
      const plan = buildPlan([
        { type: "addFile", path: filePath, content: "x" },
      ])
      expect(() => materializeFiles(projectDir, plan)).toThrow(/outside/u)
      expect(existsSync(outside())).toBeFalsy()
      expect(existsSync(path.join(projectDir, "lakeql.config.ts"))).toBeFalsy()
    }
  )

  it("materializeFiles writes plan files inside the project", () => {
    const plan = createPlan()
    plan.files["src/x.ts"] = "x"
    materializeFiles(projectDir, plan)
    expect(existsSync(path.join(projectDir, "src", "x.ts"))).toBeTruthy()
  })
})
