import { describe, expect, it, vi } from "vitest"

import { cachePromise } from "./cache-promise"

describe(cachePromise, () => {
  it("returns the cached promise and runs the factory once", async () => {
    const cache = new Map<string, Promise<number>>()
    const factory = vi.fn<() => Promise<number>>(async () => 1)
    const first = cachePromise(cache, "k", factory)
    const second = cachePromise(cache, "k", factory)

    expect(second).toBe(first)
    await expect(first).resolves.toBe(1)
    expect(factory).toHaveBeenCalledOnce()
  })

  it("evicts a rejected promise, rethrows, and retries on the next call", async () => {
    const cache = new Map<string, Promise<number>>()
    const factory = vi
      .fn<() => Promise<number>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(2)

    await expect(cachePromise(cache, "k", factory)).rejects.toThrow("boom")
    expect(cache.has("k")).toBeFalsy()
    await expect(cachePromise(cache, "k", factory)).resolves.toBe(2)
    expect(factory).toHaveBeenCalledTimes(2)
  })

  it("keeps a newer promise that replaced the rejected one", async () => {
    const cache = new Map<string, Promise<number>>()
    const deferred = Promise.withResolvers<number>()
    const failing = cachePromise(cache, "k", () => deferred.promise)
    const newer = Promise.resolve(3)
    cache.set("k", newer)
    deferred.reject(new Error("late"))

    await expect(failing).rejects.toThrow("late")
    expect(cache.get("k")).toBe(newer)
  })
})
