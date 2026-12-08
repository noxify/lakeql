/**
 * A parsed column type: a leaf is the source type text (for example
 * `"timestamp(3) with time zone"`), `array(T)` is a one-element array and
 * `row(...)` is an object keyed by field name.
 */
export type JSONType = string | JSONType[] | { [key: string]: JSONType }

export interface ParseFieldsProps {
  name: string
  type: string
  extra: string
  description: string
}

/** A column whose type the parser could not read. */
export interface UnreadableColumn {
  /** The column name. */
  name: string
  /** The type text as the data source reported it. */
  type: string
}

/** Result of {@link parseColumnsWithIssues}. */
export interface ParseColumnsResult {
  /**
   * Parsed types by column name. An unreadable type keeps its source text, so
   * a type mapper sees what the data source reported.
   */
  columns: Record<string, JSONType>
  /** The columns whose type could not be read, in input order. */
  unreadable: UnreadableColumn[]
}

/** Deepest `array(...)` / `row(...)` nesting the parser reads. */
const MAX_DEPTH = 128

class UnreadableTypeError extends Error {
  override readonly name = "UnreadableTypeError"
}

/**
 * Reads one Trino type from `source` by bracket depth. Everything that is not
 * an `array(...)` or `row(...)` is a leaf and keeps its exact text, so
 * multi-word and multi-parameter types stay whole.
 *
 * @throws {UnreadableTypeError} When the text is not a type the grammar reads.
 */
function readType(source: string): JSONType {
  let pos = 0

  const fail = (): never => {
    throw new UnreadableTypeError(
      `Cannot read type at position ${pos}: ${source}`
    )
  }

  const skipSpaces = (): void => {
    while (/\s/u.test(source[pos] ?? "")) {
      pos += 1
    }
  }

  /** Consumes `char` after optional spaces when it is next. */
  const accept = (char: string): boolean => {
    skipSpaces()
    if (source[pos] === char) {
      pos += 1
      return true
    }
    return false
  }

  /** Consumes `keyword(` after optional spaces when it is next. */
  const acceptContainer = (keyword: string): boolean => {
    skipSpaces()
    const start = pos
    if (!source.startsWith(keyword, start)) {
      return false
    }
    pos = start + keyword.length
    if (accept("(")) {
      return true
    }
    pos = start
    return false
  }

  /** A quoted name (`""` is a quote) or a run up to the next space or bracket. */
  const readFieldName = (): string => {
    skipSpaces()
    if (source[pos] === '"') {
      let name = ""
      pos += 1
      for (;;) {
        const char = source[pos]
        if (char === undefined) {
          return fail()
        }
        pos += 1
        if (char !== '"') {
          name += char
        } else if (source[pos] === '"') {
          name += '"'
          pos += 1
        } else {
          return name
        }
      }
    }
    const start = pos
    while (!/[\s(),]/u.test(source[pos] ?? " ")) {
      pos += 1
    }
    if (pos === start) {
      fail()
    }
    return source.slice(start, pos)
  }

  /** The text up to the next `,` or `)` outside parentheses. */
  const readLeaf = (): string => {
    skipSpaces()
    const start = pos
    let open = 0
    for (; pos < source.length; pos += 1) {
      const char = source[pos]
      if (char === "(") {
        open += 1
      } else if (char === ")") {
        if (open === 0) {
          break
        }
        open -= 1
      } else if (char === "," && open === 0) {
        break
      }
    }
    const leaf = source.slice(start, pos).trimEnd()
    if (open !== 0 || leaf === "") {
      fail()
    }
    return leaf
  }

  const read = (depth: number): JSONType => {
    if (depth > MAX_DEPTH) {
      fail()
    }
    if (acceptContainer("array")) {
      const item = read(depth + 1)
      if (!accept(")")) {
        fail()
      }
      return [item]
    }
    if (acceptContainer("row")) {
      const row: Record<string, JSONType> = {}
      do {
        const name = readFieldName()
        // A repeated name cannot be an object key without dropping a field.
        if (Object.hasOwn(row, name)) {
          fail()
        }
        // Own-property definition: a field named `__proto__` must not hit the
        // prototype setter.
        Object.defineProperty(row, name, {
          configurable: true,
          enumerable: true,
          value: read(depth + 1),
          writable: true,
        })
      } while (accept(","))
      if (!accept(")")) {
        fail()
      }
      return row
    }
    return readLeaf()
  }

  const type = read(0)
  skipSpaces()
  if (pos !== source.length) {
    fail()
  }
  return type
}

/**
 * Parses Trino column types and reports the columns it could not read.
 *
 * A type that cannot be read is kept as its source text in `columns` and is
 * listed in `unreadable`, so the caller can warn and treat it as a String.
 *
 * @param elements - The columns of one table, as returned by the data source.
 * @returns The parsed types by column name and the unreadable columns.
 */
export const parseColumnsWithIssues = (
  elements: ParseFieldsProps[]
): ParseColumnsResult => {
  const columns: Record<string, JSONType> = {}
  const unreadable: UnreadableColumn[] = []
  for (const element of elements) {
    const { type: sourceType } = element
    let type: JSONType
    try {
      type = readType(sourceType)
    } catch (error) {
      if (!(error instanceof UnreadableTypeError)) {
        throw error
      }
      type = sourceType
      unreadable.push({ name: element.name, type: sourceType })
    }
    // Own-property definition: a column named `__proto__` must not hit the
    // prototype setter.
    Object.defineProperty(columns, element.name, {
      configurable: true,
      enumerable: true,
      value: type,
      writable: true,
    })
  }
  return { columns, unreadable }
}

/**
 * Parses Trino column types into structured values.
 *
 * @param elements - The columns of one table, as returned by the data source.
 * @returns The parsed type of each column by name. A type that cannot be read
 *   keeps its source text; use {@link parseColumnsWithIssues} to find those.
 */
export const parseColumns = (
  elements: ParseFieldsProps[]
): Record<string, JSONType> => parseColumnsWithIssues(elements).columns
