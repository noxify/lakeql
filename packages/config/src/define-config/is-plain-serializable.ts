/**
 * Plain-serializable record detection for the default merge path.
 *
 * A value is plain-serializable when it is composed recursively only of:
 * - `null`
 * - strings
 * - finite numbers (rejects `NaN`, `Infinity`, `-Infinity`)
 * - booleans
 * - arrays (whose elements are all plain-serializable)
 * - objects whose prototype is `Object.prototype` or `null`
 *   (and whose values are all plain-serializable)
 *
 * Everything else is opaque: functions, symbols, `undefined`, `Date`, `Map`,
 * `Set`, class instances (custom prototype), `NaN`, `Infinity`, `-Infinity`,
 * and circular references.
 */

/**
 * Location and kind of the first opaque value found by
 * {@link findOpaqueValue}.
 */
export interface OpaqueValue {
  /** Dotted path to the opaque value, or `"(root)"` for the inspected value. */
  readonly path: string
  /** Human-readable kind, for example `undefined`, `a function` or `NaN`. */
  readonly kind: string
}

/**
 * Finds the first opaque (non-plain-serializable) value within `value`.
 * Returns `undefined` when the entire value is plain-serializable.
 *
 * An object that contains itself, directly or through descendants, is
 * reported as opaque at the path of the revisit, because it cannot be
 * serialized. A non-cyclic object referenced from several places is fine.
 *
 * Used in error messages to identify which field contains the opaque value
 * that prevents the default merge from proceeding.
 *
 * @param value - The value to inspect.
 * @returns The path and kind of the first opaque value, or `undefined`.
 */
export function findOpaqueValue(value: unknown): OpaqueValue | undefined {
  return findOpaque(value, "", new WeakSet())
}

function describeKind(value: unknown): string {
  switch (typeof value) {
    case "undefined": {
      return "undefined"
    }
    case "function": {
      return "a function"
    }
    case "number": {
      return String(value)
    }
    case "object": {
      const ctorName = (
        Object.getPrototypeOf(value) as { constructor?: { name?: string } }
      ).constructor?.name
      return `an instance of ${ctorName || "an unnamed class"}`
    }
    default: {
      return `a ${typeof value}`
    }
  }
}

function findOpaque(
  value: unknown,
  path: string,
  ancestors: WeakSet<object>
): OpaqueValue | undefined {
  if (value === null) {
    return undefined
  }

  switch (typeof value) {
    case "string":
    case "boolean": {
      return undefined
    }
    case "number": {
      return Number.isFinite(value)
        ? undefined
        : { path: path || "(root)", kind: describeKind(value) }
    }
    case "object": {
      return findOpaqueInObjectOrArray(value, path, ancestors)
    }
    default: {
      // function, symbol, undefined, bigint
      return { path: path || "(root)", kind: describeKind(value) }
    }
  }
}

function findOpaqueInObjectOrArray(
  value: object,
  path: string,
  ancestors: WeakSet<object>
): OpaqueValue | undefined {
  if (ancestors.has(value)) {
    return { path: path || "(root)", kind: "a circular reference" }
  }

  if (!Array.isArray(value)) {
    const proto = Object.getPrototypeOf(value)
    if (proto !== Object.prototype && proto !== null) {
      return { path: path || "(root)", kind: describeKind(value) }
    }
  }

  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        const childPath = path ? `${path}[${i}]` : `[${i}]`
        const result = findOpaque(value[i], childPath, ancestors)
        if (result !== undefined) {
          return result
        }
      }
      return undefined
    }

    for (const key of Object.keys(value)) {
      const childPath = path ? `${path}.${key}` : key
      const result = findOpaque(
        (value as Record<string, unknown>)[key],
        childPath,
        ancestors
      )
      if (result !== undefined) {
        return result
      }
    }
    return undefined
  } finally {
    ancestors.delete(value)
  }
}
