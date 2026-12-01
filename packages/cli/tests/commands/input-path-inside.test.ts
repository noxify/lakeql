import { mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { inputPathInside } from "@/commands/create-endpoint"

describe(inputPathInside, () => {
  let root: string

  beforeEach(async () => {
    root = path.join(
      tmpdir(),
      `input-inside-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(path.join(root, "out", "nested"), { recursive: true })
    await writeFile(path.join(root, "out", "nested", "endpoint.ts"), "")
    await writeFile(path.join(root, "outside.ts"), "")
    await writeFile(path.join(root, "out-sibling.ts"), "")
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it("returns the path relative to the folder for an input inside it", async () => {
    await expect(
      inputPathInside(
        path.join(root, "out"),
        path.join(root, "out", "nested", "endpoint.ts")
      )
    ).resolves.toBe(path.join("nested", "endpoint.ts"))
  })

  it("returns undefined for an input outside the folder, also with a shared name prefix", async () => {
    await expect(
      inputPathInside(path.join(root, "out"), path.join(root, "outside.ts"))
    ).resolves.toBeUndefined()
    await expect(
      inputPathInside(path.join(root, "out"), path.join(root, "out-sibling.ts"))
    ).resolves.toBeUndefined()
  })

  it("resolves symlinks of the folder and of the input", async () => {
    const linkedFolder = path.join(root, "linked-out")
    const linkedInput = path.join(root, "linked-input.ts")
    await symlink(path.join(root, "out"), linkedFolder)
    await symlink(path.join(root, "out", "nested", "endpoint.ts"), linkedInput)

    await expect(
      inputPathInside(path.join(root, "out"), linkedInput)
    ).resolves.toBe(path.join("nested", "endpoint.ts"))
    await expect(
      inputPathInside(
        linkedFolder,
        path.join(root, "out", "nested", "endpoint.ts")
      )
    ).resolves.toBe(path.join("nested", "endpoint.ts"))
  })
})
