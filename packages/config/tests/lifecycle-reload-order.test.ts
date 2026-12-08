// oxlint-disable promise/avoid-new, vitest/max-expects, unicorn/no-useless-undefined, prefer-destructuring
import type {
  AdapterFactory,
  DataSource,
  DataSourceReadStrategy,
  ResolveAuth,
} from "@lakeql/datasource"
import { describe, expect, it, vi } from "vitest"

import { createLakeQLRuntime } from "../src/create-runtime"
import { RuntimeLifecycleManager } from "../src/lifecycle-manager"
import type { LoadedLakeQLConfig } from "../src/types"

const resolveAuth = vi
  .fn<() => unknown>()
  .mockResolvedValue({}) as unknown as ResolveAuth

/** Config with one source whose connection carries a tag naming the call. */
function configFor(tag: string): LoadedLakeQLConfig {
  return {
    dataSources: {
      src: {
        adapter: "gated",
        connection: { tag },
        paging: { defaultPerPage: 100, maxRecordsPerPage: 2000 },
      },
    },
    sourcePath: ".",
  }
}

/**
 * Factory whose `createDataSource` waits for a per-tag gate, so a test
 * decides the order in which concurrent reloads finish building.
 */
function gatedFactory() {
  const gates = new Map<
    string,
    { open: () => void; fail: (error: Error) => void; promise: Promise<void> }
  >()
  const closes = new Map<string, ReturnType<typeof vi.fn>>()
  for (const tag of ["old", "a", "b"]) {
    let open!: () => void
    let fail!: (error: Error) => void
    const promise = new Promise<void>((resolve, reject) => {
      open = resolve
      fail = reject
    })
    // Avoid unhandled rejections for gates the test never awaits.
    promise.catch(() => undefined)
    gates.set(tag, { open, fail, promise })
    closes.set(tag, vi.fn<() => Promise<void>>().mockResolvedValue())
  }
  const factory: AdapterFactory = {
    adapterName: "gated",
    createDataSource(connection: unknown, name: string) {
      const tag = (connection as { tag: string }).tag
      return {
        adapter: "gated",
        name,
        tag,
        close: closes.get(tag),
      } as unknown as DataSource
    },
    // The runtime awaits the strategy, so the gate holds the build open.
    createReadStrategy({ dataSource }: { dataSource: DataSource }) {
      const tag = (dataSource as unknown as { tag: string }).tag
      return gates.get(tag)?.promise.then(
        () =>
          ({
            read: vi.fn<() => unknown>(),
          }) as unknown as DataSourceReadStrategy
      ) as unknown as DataSourceReadStrategy
    },
    createWriteStrategy() {
      return { write: vi.fn<() => unknown>() } as never
    },
  }
  return { factory, gates, closes }
}

async function setup() {
  const { factory, gates, closes } = gatedFactory()
  gates.get("old")?.open()
  const initial = await createLakeQLRuntime({
    config: configFor("old"),
    adapters: [factory],
    resolveAuth,
  })
  const manager = new RuntimeLifecycleManager(initial)
  const reload = (tag: string) =>
    manager.reload({ config: configFor(tag), adapters: [factory], resolveAuth })
  return { manager, initial, reload, gates, closes }
}

const superseded = { name: "RuntimeReloadSupersededError" }

describe("RuntimeLifecycleManager overlapping reloads", () => {
  it("keeps the newest call's runtime when an older call finishes later", async () => {
    const { manager, reload, gates, closes } = await setup()
    const older = reload("a")
    const newer = reload("b")
    gates.get("b")?.open()
    const winner = await newer
    expect(manager.runtime).toBe(winner)
    gates.get("a")?.open()
    await expect(older).rejects.toMatchObject(superseded)
    expect(manager.runtime).toBe(winner)
    expect(closes.get("a")).toHaveBeenCalledOnce()
    expect(closes.get("b")).not.toHaveBeenCalled()
    expect(closes.get("old")).toHaveBeenCalledOnce()
  })

  it("an older call that finishes first while a newer one is pending is superseded", async () => {
    const { manager, initial, reload, gates, closes } = await setup()
    const older = reload("a")
    const newer = reload("b")
    gates.get("a")?.open()
    await expect(older).rejects.toMatchObject(superseded)
    expect(manager.runtime).toBe(initial)
    expect(closes.get("a")).toHaveBeenCalledOnce()
    gates.get("b")?.open()
    const winner = await newer
    expect(manager.runtime).toBe(winner)
    expect(closes.get("old")).toHaveBeenCalledOnce()
  })

  it("keeps the previous runtime when the newest call fails", async () => {
    const { manager, initial, reload, gates, closes } = await setup()
    const older = reload("a")
    const newer = reload("b")
    gates.get("b")?.fail(new Error("boom"))
    await expect(newer).rejects.toThrow(/construction failed/u)
    expect(manager.runtime).toBe(initial)
    gates.get("a")?.open()
    await expect(older).rejects.toMatchObject(superseded)
    expect(manager.runtime).toBe(initial)
    expect(closes.get("old")).not.toHaveBeenCalled()
    expect(closes.get("a")).toHaveBeenCalledOnce()
  })

  it("a sequential reload still swaps and closes the old runtime", async () => {
    const { manager, initial, reload, gates, closes } = await setup()
    gates.get("a")?.open()
    const next = await reload("a")
    expect(manager.runtime).toBe(next)
    expect(next).not.toBe(initial)
    expect(closes.get("old")).toHaveBeenCalledOnce()
  })
})
