import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import type { MockInstance } from "vitest"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

interface SelectOptions {
  choices: { label: string; value: string }[]
}

const mockSelect =
  vi.fn<(message: string, options?: SelectOptions) => Promise<string>>()
const mockQuestion = vi.fn<(message: string) => Promise<string>>()

vi.mock(import("@topcli/prompts"), () => ({
  select: ((message: string, options?: SelectOptions) =>
    mockSelect(message, options)) as never,
  question: ((message: string) => mockQuestion(message)) as never,
}))

let testDir: string

vi.mock(import("@/path-utils"), () => ({
  getInvocationCwd: () => testDir,
  resolveFromInvocationCwd: (p: string) => path.resolve(testDir, p),
}))

const { default: initCommand } = await import("@/commands/init")

/** Answers prompts by matching the start of their message. */
function answer(answers: Record<string, string>) {
  mockSelect.mockImplementation(async (message) => {
    const key = Object.keys(answers).find((prefix) =>
      message.startsWith(prefix)
    )
    if (key === undefined) {
      throw new Error(`unexpected prompt: ${message}`)
    }
    return answers[key] as string
  })
}

async function runInit() {
  await initCommand().parseAsync([], { from: "user" })
}

describe("init", () => {
  let log: MockInstance<typeof console.log>

  beforeEach(async () => {
    testDir = await mkdtemp(path.join(tmpdir(), "lakeql-init-"))
    await mkdir(path.join(testDir, "src"))
    mockSelect.mockReset()
    mockQuestion.mockReset()
    log = vi.spyOn(console, "log").mockImplementation(() => {})
  })

  afterEach(async () => {
    log.mockRestore()
    await rm(testDir, { recursive: true, force: true })
  })

  it("offers only .ts and .mjs, with .ts recommended", async () => {
    answer({ "Config format": "ts" })
    await runInit()

    expect(mockSelect).toHaveBeenCalledWith("Config format:", {
      choices: [
        { label: "lakeql.config.ts (recommended)", value: "ts" },
        { label: "lakeql.config.mjs", value: "mjs" },
      ],
    })
    const content = await readFile(
      path.join(testDir, "lakeql.config.ts"),
      "utf-8"
    )
    expect(content).toContain('import { defineConfig } from "@lakeql/config"')
    expect(content).toContain('sourcePath: "src"')
  })

  it("writes lakeql.config.mjs when chosen", async () => {
    answer({ "Config format": "mjs" })
    await runInit()

    expect(existsSync(path.join(testDir, "lakeql.config.mjs"))).toBeTruthy()
    expect(existsSync(path.join(testDir, "lakeql.config.ts"))).toBeFalsy()
  })

  it("detects every supported extension as an existing config", async () => {
    await writeFile(
      path.join(testDir, "lakeql.config.mts"),
      "export default {}\n"
    )
    answer({ "lakeql.config.mts already exists": "no" })
    await runInit()

    expect(mockSelect).toHaveBeenCalledWith(
      "lakeql.config.mts already exists. Overwrite?",
      expect.anything()
    )
    expect(existsSync(path.join(testDir, "lakeql.config.ts"))).toBeFalsy()
  })

  it("replaces an existing config with another extension on overwrite", async () => {
    await writeFile(
      path.join(testDir, "lakeql.config.mjs"),
      "export default {}\n"
    )
    answer({ "lakeql.config.mjs already exists": "yes", "Config format": "ts" })
    await runInit()

    expect(existsSync(path.join(testDir, "lakeql.config.ts"))).toBeTruthy()
    expect(existsSync(path.join(testDir, "lakeql.config.mjs"))).toBeFalsy()
  })

  it("warns about a leftover JSON config and does not treat it as a config", async () => {
    await writeFile(path.join(testDir, "lakeql.config.json"), "{}\n")
    answer({ "Config format": "ts" })
    await runInit()

    const output = log.mock.calls.map((call) => String(call[0])).join("\n")
    expect(output).toMatch(/lakeql\.config\.json is not supported/u)
    expect(mockSelect).not.toHaveBeenCalledWith(
      expect.stringContaining("already exists"),
      expect.anything()
    )
    expect(existsSync(path.join(testDir, "lakeql.config.json"))).toBeTruthy()
  })
})
