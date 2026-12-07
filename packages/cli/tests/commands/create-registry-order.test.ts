import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockGlobby = vi.fn<(...args: unknown[]) => Promise<string[]>>()

vi.mock(
  import("globby"),
  () =>
    ({
      globby: (...args: unknown[]) => mockGlobby(...args),
    }) as never
)

let targetPath = ""

vi.mock(import("@/config"), () => ({
  resolveSourcePath: () => Promise.resolve(targetPath),
}))

const { runConfigRegistryGeneration } =
  await import("@/commands/create-registry")

const generate = async (listing: string[]) => {
  mockGlobby.mockResolvedValueOnce(listing)
  await runConfigRegistryGeneration()
  return readFile(path.join(targetPath, "config-registry.ts"), "utf-8")
}

describe(runConfigRegistryGeneration, () => {
  beforeEach(async () => {
    targetPath = await mkdtemp(path.join(tmpdir(), "lakeql-registry-"))
    await mkdir(targetPath, { recursive: true })
  })

  afterEach(async () => {
    await rm(targetPath, { force: true, recursive: true })
  })

  it("orders the registry by byte-wise posix path whatever order the listing has", async () => {
    const sorted = [
      "schemas/Zed/config.ts",
      "schemas/_x/config.ts",
      "schemas/alpha/config.ts",
      "schemas/t0/config.ts",
      "schemas/t1/config.ts",
      "schemas/t10/config.ts",
      "schemas/ä/config.ts",
    ]
    const listings = [
      sorted,
      [...sorted].toReversed(),
      [
        sorted[3],
        sorted[6],
        sorted[0],
        sorted[5],
        sorted[1],
        sorted[4],
        sorted[2],
      ],
    ] as string[][]
    const outputs = [
      await generate(listings[0] as string[]),
      await generate(listings[1] as string[]),
      await generate(listings[2] as string[]),
    ] as [string, string, string]
    expect(outputs[1]).toBe(outputs[0])
    expect(outputs[2]).toBe(outputs[0])
    // The formatter reorders the import lines, so compare each config_N to its path.
    const byIndex = new Map(
      [
        ...outputs[0].matchAll(
          /config_(?<index>\d+) \} from "\.\/(?<file>.+)"/gu
        ),
      ].map((m) => [
        Number(m.groups?.index),
        `${JSON.parse(`"${m.groups?.file}"`) as string}.ts`,
      ])
    )
    expect(sorted.map((_, index) => byIndex.get(index))).toStrictEqual(sorted)
  })
})
