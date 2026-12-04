import { describe, expect, it, vi } from "vitest"

import { FabricClientError } from "../src/errors"
import { withRetry } from "../src/retry"

const succeed = () => vi.fn<() => Promise<string>>().mockResolvedValue("ok")

describe("withRetry config validation", () => {
  it("uses the defaults for undefined fields", async () => {
    const fn = succeed()
    const result = await withRetry(fn, {
      maxRetries: undefined,
      initialDelay: undefined,
      maxDelay: undefined,
      backoffMultiplier: undefined,
    })
    expect(result).toBe("ok")
    expect(fn).toHaveBeenCalledOnce()
  })

  it.each([
    ["maxRetries", { maxRetries: -1 }],
    ["maxRetries", { maxRetries: Number.NaN }],
    ["maxRetries", { maxRetries: 1.5 }],
    ["initialDelay", { initialDelay: -5 }],
    ["initialDelay", { initialDelay: Number.NaN }],
    ["maxDelay", { maxDelay: -1 }],
    ["maxDelay", { maxDelay: Number.NaN }],
    ["initialDelay", { initialDelay: 50_000, maxDelay: 100 }],
    ["backoffMultiplier", { backoffMultiplier: 0 }],
    ["backoffMultiplier", { backoffMultiplier: 0.5 }],
    ["backoffMultiplier", { backoffMultiplier: -2 }],
    ["backoffMultiplier", { backoffMultiplier: Number.NaN }],
  ])(
    "throws FabricClientError naming %s for %j without calling fn",
    async (name, config) => {
      const fn = succeed()
      const promise = withRetry(fn, config)
      await expect(promise).rejects.toThrow(FabricClientError)
      await expect(promise).rejects.toThrow(name)
      expect(fn).not.toHaveBeenCalled()
    }
  )

  it("accepts boundary values", async () => {
    const fn = succeed()
    await expect(
      withRetry(fn, {
        maxRetries: 0,
        initialDelay: 0,
        maxDelay: 0,
        backoffMultiplier: 1,
      })
    ).resolves.toBe("ok")
    expect(fn).toHaveBeenCalledOnce()
  })
})
