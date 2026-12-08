/**
 * Thrown by `RuntimeLifecycleManager.reload()` when a newer `reload()` call
 * was made while this one was still building its runtime.
 *
 * The runtime built by the superseded call has already been closed and was
 * never active. The active runtime is unchanged by the superseded call.
 */
export class RuntimeReloadSupersededError extends Error {
  override readonly name = "RuntimeReloadSupersededError"
  constructor() {
    super(
      "Runtime reload was superseded by a newer reload call; its runtime was closed and discarded"
    )
  }
}
