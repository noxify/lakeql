import type { AdapterFactory, DataSource } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { createLakeQLRuntime } from "../src/create-runtime"

describe("runtime.close() error reporting", () => {
  it("collects every close error in an AggregateError cause", async () => {
    const errorA = new Error("close a")
    const errorB = new Error("close b")
    const closed: string[] = []
    const factory: AdapterFactory = {
      adapterName: "fake",
      createDataSource(_config: unknown, sourceName: string) {
        return {
          close: () => {
            closed.push(sourceName)
            if (sourceName === "a") {
              return Promise.reject(errorA)
            }
            if (sourceName === "b") {
              return Promise.reject(errorB)
            }
            return Promise.resolve()
          },
        } as unknown as DataSource
      },
      createReadStrategy: () => ({}) as never,
      createWriteStrategy: () => ({}) as never,
    }
    const paging = { defaultPerPage: 100, maxRecordsPerPage: 2000 }
    const entry = { adapter: "fake", connection: {}, paging }
    const runtime = await createLakeQLRuntime({
      config: {
        dataSources: { a: entry, b: entry, c: entry },
        sourcePath: ".",
      },
      adapters: [factory],
      resolveAuth: () => Promise.resolve({}),
    })

    const error = await runtime.close().catch((error_: unknown) => error_)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(
      "One or more data sources failed to close"
    )
    const { cause } = error as Error
    expect(cause).toBeInstanceOf(AggregateError)
    expect((cause as AggregateError).errors).toStrictEqual([errorA, errorB])
    expect(closed).toStrictEqual(["a", "b", "c"])
  })
})
