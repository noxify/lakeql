import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ADAPTERS } from "../src/features/adapters"
import { exitOnDuplicateValues } from "../src/materialize"
import {
  resolveAdaptersFromFlag,
  resolveDsNamesFromFlag,
} from "../src/prompts/adapters"
import {
  projectNameError,
  validateProjectName,
} from "../src/prompts/project-name"
import { resolveLocalTemplateDir } from "../src/runtime/local-template"

const cancelMock = vi.hoisted(() => vi.fn<(message?: string) => void>())

vi.mock(import("@clack/prompts"), async (importOriginal) => ({
  ...(await importOriginal()),
  cancel: cancelMock,
}))

class ExitError extends Error {
  override name = "ExitError"
}

const trino = ADAPTERS.find((a) => a.id === "trino")
const fabric = ADAPTERS.find((a) => a.id === "fabric")
if (!trino || !fabric) {
  throw new Error("adapters missing")
}

describe("create-app input rules", () => {
  beforeEach(() => {
    cancelMock.mockClear()
    vi.spyOn(process, "exit").mockImplementation((() => {
      throw new ExitError("exit")
    }) as never)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("--ds-names", () => {
    it.each(["__proto__", "my-source", "Trino", "", "1a", "a b"])(
      "rejects %j",
      (name) => {
        expect(() => resolveDsNamesFromFlag([trino], [name])).toThrow(ExitError)
        expect(cancelMock).toHaveBeenCalledOnce()
      }
    )

    it("accepts names the prompt accepts", () => {
      expect(resolveDsNamesFromFlag([trino], ["my_source1"])).toStrictEqual({
        trino: "my_source1",
      })
    })
  })

  describe("--adapters", () => {
    it("rejects a duplicate adapter", () => {
      expect(() => resolveAdaptersFromFlag(["trino", "trino"])).toThrow(
        ExitError
      )
      expect(cancelMock).toHaveBeenCalledWith(expect.stringContaining("trino"))
    })

    it("accepts distinct adapters", () => {
      expect(resolveAdaptersFromFlag(["trino", "fabric"])).toHaveLength(2)
    })
  })

  describe(projectNameError, () => {
    it.each([
      "_x",
      "-x",
      "_",
      "-",
      "node_modules",
      "a".repeat(215),
      "Upper",
      "",
    ])("rejects %j", (name) => {
      expect(projectNameError(name)).toBeTypeOf("string")
    })

    it.each(["my-app", "app_2", "x", "a".repeat(214), "a_b-c"])(
      "accepts %j",
      (name) => {
        expect(projectNameError(name)).toBeUndefined()
      }
    )

    it("validateProjectName cancels on an invalid name", () => {
      expect(() => validateProjectName("_x")).toThrow(ExitError)
      expect(cancelMock).toHaveBeenCalledOnce()
    })
  })

  describe(exitOnDuplicateValues, () => {
    it("ends duplicate data source names in a cancel message", () => {
      expect(() => exitOnDuplicateValues({ fabric: "x", trino: "x" })).toThrow(
        ExitError
      )
      expect(cancelMock).toHaveBeenCalledWith(expect.stringContaining('"x"'))
    })

    it("accepts unique names", () => {
      expect(() =>
        exitOnDuplicateValues({ fabric: "y", trino: "x" })
      ).not.toThrow()
    })
  })

  describe("--local", () => {
    it("rejects an empty path", () => {
      expect(() => resolveLocalTemplateDir("", "/cwd")).toThrow(/--local/u)
    })
  })

  describe("registry lookup", () => {
    let dir: string

    beforeEach(async () => {
      dir = await mkdtemp(path.join(tmpdir(), "create-app-input-"))
      await writeFile(
        path.join(dir, "package.json"),
        JSON.stringify({
          dependencies: { "@lakeql/api": "workspace:*" },
          devDependencies: {},
          name: "lakeql-app",
        })
      )
    })

    afterEach(async () => {
      await rm(dir, { force: true, recursive: true })
      vi.unstubAllGlobals()
    })

    it("treats a reply without version as a failed lookup", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn<() => Promise<Response>>().mockResolvedValue({
          json: async () => ({}),
          ok: true,
        } as Response)
      )
      const { updatePackageJson } = await import("../src/runtime/package-json")
      const unpinned = await updatePackageJson(dir, "my-app", {}, {}, false)
      const pkg = JSON.parse(
        await import("node:fs/promises").then((fs) =>
          fs.readFile(path.join(dir, "package.json"), "utf-8")
        )
      ) as { dependencies: Record<string, string> }
      expect(pkg.dependencies["@lakeql/api"]).toBe("*")
      expect(unpinned).toStrictEqual(["@lakeql/api"])
    })

    it("reports nothing unpinned when every lookup succeeds", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn<() => Promise<Response>>().mockResolvedValue({
          json: async () => ({ version: "1.2.3" }),
          ok: true,
        } as Response)
      )
      const { updatePackageJson } = await import("../src/runtime/package-json")
      await expect(
        updatePackageJson(dir, "my-app", {}, {}, false)
      ).resolves.toStrictEqual([])
    })
  })
})
