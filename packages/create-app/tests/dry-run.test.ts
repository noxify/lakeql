import { existsSync } from "node:fs"
import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
// Run the enabled clack tasks sequentially without a TTY spinner.
// oxlint-disable-next-line vitest/prefer-import-in-mock
vi.mock("@clack/prompts", () => ({
  note: vi.fn<() => void>(),
  tasks: vi.fn<
    (list: { enabled?: boolean; task: () => unknown }[]) => Promise<void>
  >(async (list) => {
    for (const item of list) {
      if (item.enabled !== false) {
        // eslint-disable-next-line no-await-in-loop
        await item.task()
      }
    }
  }),
}))
// oxlint-disable-next-line import/first
import { executeTasks } from "../src/runtime/execute-tasks"

describe("executeTasks with dryRun", () => {
  let dir = ""
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "lakeql-dry-run-"))
    vi.spyOn(console, "log").mockReturnValue()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await rm(dir, { force: true, recursive: true })
  })

  it("writes nothing and does not create the target directory", async () => {
    const targetDir = path.join(dir, "my-app")
    await executeTasks({
      adapters: [],
      authStrategy: "none",
      dryRun: true,
      dsNames: {},
      installDeps: true,
      localTemplateDir: fileURLToPath(
        new URL("../../../templates/app", import.meta.url)
      ),
      packageManager: "pnpm",
      projectName: "my-app",
      targetDir,
    })
    expect(existsSync(targetDir)).toBeFalsy()
    await expect(readdir(dir)).resolves.toStrictEqual([])
  })
})
