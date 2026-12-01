import { mkdir, rm, writeFile } from "node:fs/promises"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const importMock = vi.fn<() => Promise<unknown>>()

vi.mock(import("jiti"), () => ({
  createJiti: () => ({ import: importMock }) as never,
}))

const { loadEndpointDefinition } =
  await import("@/pipeline/load-endpoint-definition")

describe("loadEndpointDefinition module resolution failures", () => {
  let workDir: string

  beforeEach(async () => {
    workDir = path.join(
      import.meta.dirname,
      `.tmp-load-${Date.now()}-${Math.random().toString(36).slice(2)}`
    )
    await mkdir(workDir, { recursive: true })
    await writeFile(path.join(workDir, "endpoint.ts"), "export default {}\n")
    importMock.mockReset()
  })

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true })
  })

  it("adds an install hint when @lakeql/endpoint cannot be resolved", async () => {
    importMock.mockRejectedValue(
      Object.assign(new Error("Cannot find module '@lakeql/endpoint'"), {
        code: "MODULE_NOT_FOUND",
      })
    )

    const error = await loadEndpointDefinition(
      path.join(workDir, "endpoint.ts")
    ).catch((error_: unknown) => error_)

    expect(error).toMatchObject({ code: "ENDPOINT_LOAD_FAILED" })
    expect((error as { hint?: string }).hint).toContain("@lakeql/endpoint")
  })

  it("adds no hint for a module that is not @lakeql/endpoint", async () => {
    importMock.mockRejectedValue(
      Object.assign(new Error("Cannot find module 'other-package'"), {
        code: "MODULE_NOT_FOUND",
      })
    )

    const error = await loadEndpointDefinition(
      path.join(workDir, "endpoint.ts")
    ).catch((error_: unknown) => error_)

    expect(error).toMatchObject({ code: "ENDPOINT_LOAD_FAILED" })
    expect((error as { hint?: string }).hint).toBeUndefined()
  })

  it("returns the default export of a code file as kind code, unvalidated", async () => {
    importMock.mockResolvedValue({ default: { fields: "not validated" } })

    await expect(
      loadEndpointDefinition(path.join(workDir, "endpoint.ts"))
    ).resolves.toStrictEqual({
      value: { fields: "not validated" },
      kind: "code",
    })
  })

  it("returns parsed JSON as kind json", async () => {
    const jsonPath = path.join(workDir, "endpoint.json")
    await writeFile(jsonPath, '{"fields":[]}')

    await expect(loadEndpointDefinition(jsonPath)).resolves.toStrictEqual({
      value: { fields: [] },
      kind: "json",
    })
  })
})
