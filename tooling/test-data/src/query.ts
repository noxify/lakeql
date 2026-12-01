import { TrinoClient } from "@lakeql/trino-client"
import { cli } from "cleye"

import { MINITRINO } from "./seed/defaults"

const parsed = cli({
  name: "query",
  parameters: ["<sql>"],
  flags: {
    format: {
      type: String,
      alias: "f",
      default: "table",
      description: 'Output format: "table" | "json" | "csv" (default: table)',
    },
    catalog: {
      type: String,
      default: MINITRINO.trino.catalog,
      description: `Trino catalog (default: ${MINITRINO.trino.catalog})`,
    },
    schema: {
      type: String,
      alias: "s",
      description: "Trino schema to use",
    },
  },
  strictFlags: true,
})

type OutputFormat = "table" | "json" | "csv"

function validateFormat(value: string): OutputFormat {
  if (value !== "table" && value !== "json" && value !== "csv") {
    // eslint-disable-next-line no-console
    console.error(`Invalid format "${value}". Allowed values: table, json, csv`)
    process.exit(1)
  }
  return value
}

function formatTable(columns: string[], rows: unknown[][]): string {
  if (rows.length === 0) {
    return "(0 rows)"
  }

  // Calculate column widths
  const widths = columns.map((col, i) =>
    Math.max(col.length, ...rows.map((row) => String(row[i] ?? "NULL").length))
  )

  const separator = widths.map((w) => "─".repeat(w + 2)).join("┼")
  const header = columns
    .map((col, i) => ` ${col.padEnd(widths[i] ?? 0)} `)
    .join("│")

  const dataRows = rows.map((row) =>
    row
      .map((val, i) => ` ${String(val ?? "NULL").padEnd(widths[i] ?? 0)} `)
      .join("│")
  )

  return [header, separator, ...dataRows, "", `(${rows.length} rows)`].join(
    "\n"
  )
}

function escape(val: unknown) {
  const str = String(val ?? "")
  return str.includes(",") || str.includes('"') || str.includes("\n")
    ? `"${str.replaceAll('"', '""')}"`
    : str
}

function formatCsv(columns: string[], rows: unknown[][]): string {
  const lines = [
    columns.map(escape).join(","),
    ...rows.map((row) => row.map(escape).join(",")),
  ]

  return lines.join("\n")
}

async function main() {
  const { sql } = parsed._
  const format = validateFormat(parsed.flags.format)

  if (!sql) {
    // eslint-disable-next-line no-console
    console.error("Please provide a SQL query as argument.")
    // eslint-disable-next-line no-console
    console.error(
      'Example: pnpm query "SELECT * FROM hive.test.products LIMIT 5"'
    )
    process.exit(1)
  }

  const client = new TrinoClient({
    host: MINITRINO.trino.host,
    port: MINITRINO.trino.port,
    auth: MINITRINO.trino.auth,
    catalog: parsed.flags.catalog,
    schema: parsed.flags.schema,
  })

  try {
    // Run the statement exactly once. The client hands the column metadata to
    // `transform` with every row, so the names are read from the same run (a
    // second request would execute the statement again, which duplicates an
    // INSERT). A result without rows therefore has no column names.
    let columnNames: string[] = []
    const rows = await client.query<unknown[]>({
      sql,
      transform: (row, columns) => {
        if (columnNames.length === 0) {
          columnNames = columns.map((column) => column.name)
        }
        return row
      },
    })

    if (format === "json") {
      // Convert to array of objects
      const objects = rows.map((row) =>
        Object.fromEntries(
          columnNames.map((col, i) => [col, (row as unknown[])[i]])
        )
      )
      // eslint-disable-next-line no-console
      console.log(JSON.stringify(objects, null, 2))
    } else if (format === "csv") {
      // eslint-disable-next-line no-console
      console.log(formatCsv(columnNames, rows as unknown[][]))
    } else {
      // eslint-disable-next-line no-console
      console.log(formatTable(columnNames, rows as unknown[][]))
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // eslint-disable-next-line no-console
    console.error(`Query failed: ${message}`)
    process.exit(1)
  }
}

try {
  await main()
} catch (error) {
  // eslint-disable-next-line no-console
  console.error(error)
  process.exit(1)
}
