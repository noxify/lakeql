/**
 * Promise cache helper inspired by Fumadocs:
 * https://www.fumadocs.dev/docs/markdown/mermaid
 *
 * A rejected promise is removed from the cache, so the next call retries. The
 * entry is removed only while the cache still holds that same promise.
 */
export function cachePromise<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  setPromise: () => Promise<T>
): Promise<T> {
  const cached = cache.get(key)
  if (cached) {
    return cached
  }
  const promise = setPromise()
  cache.set(key, promise)
  promise.catch(() => {
    if (cache.get(key) === promise) {
      cache.delete(key)
    }
  })
  return promise
}
