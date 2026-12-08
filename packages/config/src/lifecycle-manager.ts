import { createLakeQLRuntime } from "./create-runtime"
import { RuntimeReloadSupersededError } from "./errors"
import type { CreateLakeQLRuntimeOptions, LakeQLRuntime } from "./types"

/**
 * Manages a single active LakeQL runtime with safe reload semantics.
 *
 * During reload, a new runtime is created first. The old runtime is
 * only closed after the new one resolves successfully. If creation
 * fails, the old runtime remains active and the construction error
 * propagates to the caller.
 *
 * Overlapping reloads follow "latest call wins": only the most recent
 * `reload()` call can become active, whatever order the calls finish in.
 * An older call that finishes building after a newer call was made closes
 * its own runtime and rejects with {@link RuntimeReloadSupersededError}.
 * If the newest call fails, the runtime that was active before it stays
 * active; an older call never takes its place.
 *
 * If the old runtime's `close()` rejects after a successful swap,
 * the new runtime remains active and the close error propagates.
 */
export class RuntimeLifecycleManager {
  #runtime: LakeQLRuntime
  #latestCall = 0

  /**
   * @param initialRuntime - The first active runtime instance.
   */
  constructor(initialRuntime: LakeQLRuntime) {
    this.#runtime = initialRuntime
  }

  /** The currently active runtime instance. */
  get runtime(): LakeQLRuntime {
    return this.#runtime
  }

  /**
   * Reloads the runtime with new configuration.
   *
   * Creates a new runtime before closing the old one. If creation
   * fails, the old runtime remains active and the error propagates.
   * If the old runtime's `close()` rejects after a successful swap,
   * the new runtime is still exposed as active and the close error
   * propagates to the caller.
   *
   * When calls overlap, the latest call wins: a call that is no longer the
   * most recent one when its runtime is built closes that runtime and
   * rejects, leaving the active runtime untouched. This holds even if the
   * newest call later fails; the previously active runtime then stays active.
   *
   * @param options - New configuration for the replacement runtime.
   * @returns The new active runtime.
   * @throws {Error} If `createLakeQLRuntime` rejects (old runtime preserved).
   * @throws {RuntimeReloadSupersededError} If a newer `reload()` call was made
   *   before this one finished (this call's runtime is closed, never active).
   * @throws {Error} If old runtime `close()` rejects (new runtime still active).
   */
  async reload(options: CreateLakeQLRuntimeOptions): Promise<LakeQLRuntime> {
    this.#latestCall += 1
    const call = this.#latestCall
    // Step 1: Create the new runtime. If this fails, old runtime stays active.
    const newRuntime = await createLakeQLRuntime(options)
    // A newer call exists: this runtime must not become active.
    if (call !== this.#latestCall) {
      await newRuntime.close()
      throw new RuntimeReloadSupersededError()
    }

    // Step 2: Swap the active runtime reference before closing old.
    const oldRuntime = this.#runtime
    this.#runtime = newRuntime

    // Step 3: Close old runtime. Error propagates but new runtime remains active.
    await oldRuntime.close()

    return newRuntime
  }
}
