import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

/**
 * NFR6 guard of the LakeQL 2.0 endpoints spec: data-source packages address
 * the data source by column only, never by an endpoint field's API `name`.
 *
 * Behavioural tests with transformed columns cover the effect on read, write,
 * partitioning and auto-fill. This scan covers the pattern, so a future change
 * cannot silently reintroduce a `name`-based column access:
 *
 * 1. Data-source packages do not import endpoint-definition types. The only
 *    name-carrying input they get is `EndpointFieldNode` (with `name` and
 *    `column`) or a table definition whose `name` already is the column.
 * 2. SQL identifiers are never built from a `.name` property (`sql.id(x.name)`,
 *    `sql.ref(x.name)`); they use the column.
 * 3. `sql.raw` never interpolates a column, field or `.name` value.
 */

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..")

/** Packages that talk to a data source or shape its rows. */
const DATA_SOURCE_PACKAGES = [
  "storage",
  "parquet",
  "adapter-trino",
  "adapter-fabric",
  "adapter-clickhouse",
  "query-builder",
  "response-transformer",
  "sql-read-strategy",
] as const

/** Symbols data-source packages may import from `@lakeql/schema-generator`. */
const ALLOWED_SCHEMA_GENERATOR_IMPORTS = new Set([
  "AUTO_FILL_WRITE_TIMESTAMP",
  "PartitioningComponent",
])

/** Recursively collects `.ts` source files below `dir`. */
function collectSourceFiles(dir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full))
    } else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) {
      files.push(full)
    }
  }
  return files
}

/** `[relative path, content]` for every source file of the scanned packages. */
function readDataSourceSources(): [string, string][] {
  return DATA_SOURCE_PACKAGES.flatMap((pkg) =>
    collectSourceFiles(path.join(REPO_ROOT, "packages", pkg, "src")).map(
      (file): [string, string] => [
        path.relative(REPO_ROOT, file),
        readFileSync(file, "utf-8"),
      ]
    )
  )
}

/**
 * Returns the imports of `source` that rule 1 forbids: anything from
 * `@lakeql/endpoint`, and anything from `@lakeql/schema-generator` outside the
 * allowlist (including default and namespace imports).
 */
export function forbiddenDefinitionImports(source: string): string[] {
  const findings: string[] = []
  // One import clause: a named list, a namespace import or a default import.
  const importRe =
    /import\s+(?:type\s+)?(?<clause>\{[^}]*\}|\*\s+as\s+[\w$]+|[\w$]+)\s+from\s+"(?<specifier>@lakeql\/(?:schema-generator|endpoint)[^"]*)"/gu
  for (const match of source.matchAll(importRe)) {
    const clause = (match.groups?.clause ?? "").trim()
    const specifier = match.groups?.specifier ?? ""
    const named = /^\{(?<list>[^}]*)\}$/u.exec(clause)
    if (specifier.startsWith("@lakeql/endpoint") || named === null) {
      findings.push(`${specifier}: ${clause}`)
      continue
    }
    for (const raw of (named.groups?.list ?? "").split(",")) {
      const [symbol = ""] = raw
        .trim()
        .replace(/^type\s+/u, "")
        .split(/\s+as\s+/u)
      if (symbol !== "" && !ALLOWED_SCHEMA_GENERATOR_IMPORTS.has(symbol)) {
        findings.push(`${specifier}: ${symbol}`)
      }
    }
  }
  return findings
}

/** Returns identifier calls of `source` built from a `.name` property (rule 2). */
export function nameBasedIdentifiers(source: string): string[] {
  const re = /sql\.(?:id|ref)\(\s*[\w$.?![\]]*\.name\s*[,)]/gu
  return [...source.matchAll(re)].map((match) => match[0])
}

/** Returns `sql.raw` interpolations of a column, field or `.name` (rule 3). */
export function rawColumnInterpolations(source: string): string[] {
  const findings: string[] = []
  for (const call of source.matchAll(/sql\.raw\(\s*`(?<body>[^`]*)`/gu)) {
    const body = call.groups?.body ?? ""
    for (const expr of body.matchAll(/\$\{(?<value>[^}]*)\}/gu)) {
      const value = expr.groups?.value ?? ""
      if (/\bcolumns?\b|\bfields?\b|\.name\b/u.test(value)) {
        findings.push(`\${${value}}`)
      }
    }
  }
  return findings
}

/**
 * Builds a template placeholder as plain text for matcher samples, so the
 * samples need no literal placeholder inside a regular string.
 */
function ph(expr: string): string {
  return `$${"{"}${expr}}`
}

describe("column access guard (NFR6)", () => {
  const sources = readDataSourceSources()

  it("scans every data-source package", () => {
    for (const pkg of DATA_SOURCE_PACKAGES) {
      expect(
        sources.some(([file]) => file.startsWith(`packages/${pkg}/src/`))
      ).toBeTruthy()
    }
  })

  it("imports no endpoint-definition types into data-source packages", () => {
    const violations = sources.flatMap(([file, source]) =>
      forbiddenDefinitionImports(source).map((finding) => `${file}: ${finding}`)
    )
    expect(violations).toStrictEqual([])
  })

  it("builds no SQL identifier from a `.name` property", () => {
    const violations = sources.flatMap(([file, source]) =>
      nameBasedIdentifiers(source).map((finding) => `${file}: ${finding}`)
    )
    expect(violations).toStrictEqual([])
  })

  it("interpolates no column, field or name into sql.raw", () => {
    const violations = sources.flatMap(([file, source]) =>
      rawColumnInterpolations(source).map((finding) => `${file}: ${finding}`)
    )
    expect(violations).toStrictEqual([])
  })
})

describe("column access guard matchers", () => {
  it("flags definition imports and accepts the allowlist", () => {
    expect(
      forbiddenDefinitionImports(
        [
          'import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"',
          'import { effectiveColumn as col } from "@lakeql/schema-generator/endpoint-schema"',
          'import * as schema from "@lakeql/schema-generator/json-schema"',
          'import { endpointFieldMap } from "@lakeql/endpoint"',
          'import { AUTO_FILL_WRITE_TIMESTAMP } from "@lakeql/schema-generator/endpoint-schema"',
          'import type { PartitioningComponent } from "@lakeql/schema-generator/endpoint-schema"',
        ].join("\n")
      )
    ).toStrictEqual([
      "@lakeql/schema-generator/endpoint-schema: FieldDefinition",
      "@lakeql/schema-generator/endpoint-schema: effectiveColumn",
      "@lakeql/schema-generator/json-schema: * as schema",
      "@lakeql/endpoint: { endpointFieldMap }",
    ])
  })

  it("flags identifiers built from `.name` and accepts columns", () => {
    expect(
      nameBasedIdentifiers(
        "sql.id(node.name); sql.ref(field.name, x); sql.id(node.column); sql.id(column)"
      )
    ).toStrictEqual(["sql.id(node.name)", "sql.ref(field.name,"])
  })

  it("flags raw interpolation of columns and accepts numbers and tables", () => {
    expect(
      rawColumnInterpolations(
        [
          `sql.raw(\`to_unixtime(${ph("column")})\`)`,
          `sql.raw(\`x(${ph("node.name")})\`)`,
          `sql.raw(\`FETCH FIRST ${ph("limit")} ROWS ONLY\`)`,
          "sql.raw(tableName)",
        ].join("; ")
      )
    ).toStrictEqual([ph("column"), ph("node.name")])
  })
})
