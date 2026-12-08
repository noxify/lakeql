/**
 * Renders one result cell as text. `null` and `undefined` are empty, dates are
 * ISO strings, and objects and arrays are JSON (bigint values inside become
 * strings, since `JSON.stringify` cannot serialize them).
 *
 * @param val - The cell value as returned by the Trino client.
 * @returns The text to print for the cell.
 */
export function cellText(val: unknown): string {
  if (val === null || val === undefined) {
    return ""
  }
  if (typeof val === "bigint") {
    return String(val)
  }
  if (val instanceof Date) {
    return val.toISOString()
  }
  if (typeof val === "object") {
    return JSON.stringify(val, (_key, inner: unknown) =>
      typeof inner === "bigint" ? String(inner) : inner
    )
  }
  return String(val)
}

function tableCell(val: unknown): string {
  return val === null || val === undefined ? "NULL" : cellText(val)
}

export function formatTable(columns: string[], rows: unknown[][]): string {
  if (rows.length === 0) {
    return "(0 rows)"
  }
  // Calculate column widths
  const widths = columns.map((col, i) =>
    Math.max(col.length, ...rows.map((row) => tableCell(row[i]).length))
  )
  const separator = widths.map((w) => "─".repeat(w + 2)).join("┼")
  const header = columns
    .map((col, i) => ` ${col.padEnd(widths[i] ?? 0)} `)
    .join("│")
  const dataRows = rows.map((row) =>
    row.map((val, i) => ` ${tableCell(val).padEnd(widths[i] ?? 0)} `).join("│")
  )
  return [header, separator, ...dataRows, "", `(${rows.length} rows)`].join(
    "\n"
  )
}

export function escape(val: unknown): string {
  const str = cellText(val)
  return str.includes(",") || str.includes('"') || str.includes("\n")
    ? `"${str.replaceAll('"', '""')}"`
    : str
}

export function formatCsv(columns: string[], rows: unknown[][]): string {
  const lines = [
    columns.map(escape).join(","),
    ...rows.map((row) => row.map(escape).join(",")),
  ]
  return lines.join("\n")
}

/**
 * Renders rows as a JSON array of objects keyed by column name.
 *
 * @param columns - The column names, in row order.
 * @param rows - The result rows.
 * @returns The pretty-printed JSON text.
 * @throws {Error} When two columns share a name, because an object cannot hold both.
 */
export function formatJson(columns: string[], rows: unknown[][]): string {
  const seen = new Set<string>()
  for (const col of columns) {
    if (seen.has(col)) {
      throw new Error(
        `Duplicate column name "${col}" cannot be shown as JSON. Alias one of the columns.`
      )
    }
    seen.add(col)
  }
  const objects = rows.map((row) =>
    Object.fromEntries(columns.map((col, i) => [col, row[i]]))
  )
  return JSON.stringify(objects, null, 2)
}
