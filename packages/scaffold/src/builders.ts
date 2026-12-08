/**
 * File content builders that generate source strings from a Plan.
 */

import { compareCodeUnits } from "./compare"
import type { Plan } from "./ops"
import type { TsValue } from "./ts-serializer"
import { printKey, serializeTs } from "./ts-serializer"

/** Renders a `# ===`-style section header for the `.env.example`. */
function envSection(title: string): string {
  return [
    "# ─────────────────────────────────────────",
    `# ${title}`,
    "# ─────────────────────────────────────────",
  ].join("\n")
}

/**
 * Generate `.env.example` content from the plan's env groups.
 *
 * Each group (contributed by a feature, e.g. auth or an adapter) becomes a
 * labelled section, emitted in the order the groups were added (auth first,
 * then data sources in selection order), followed by the always-present
 * GraphQL API section. A short intro comment points to the docs and repository.
 */
export function generateEnvExample(plan: Plan): string {
  const intro = [
    "# Environment variables for your LakeQL app.",
    "# Copy this file to .env and fill in the values.",
    "#",
    "# Docs:  https://lakeql.dev/docs",
    "# Repo:  https://github.com/noxify/lakeql",
  ].join("\n")

  // Each block is a self-contained string; blocks are joined with a blank
  // line so sections are always visually separated.
  const blocks: string[] = [intro]

  for (const { group, vars } of plan.envGroups) {
    const lines = Object.entries(vars)
      .toSorted(([a], [b]) => compareCodeUnits(a, b))
      .map(([key, value]) => `${key}=${value}`)
    if (lines.length > 0) {
      blocks.push([envSection(group), ...lines].join("\n"))
    }
  }

  // Static API vars, unless the plan defines the key itself (the plan owns it,
  // as in `generateEnvTs`).
  const planKeys = new Set(plan.envGroups.flatMap((g) => Object.keys(g.vars)))
  const apiLines = [`API_PORT=4000`, `API_LOGGER="warn"`].filter(
    (line) => !planKeys.has(line.slice(0, line.indexOf("=")))
  )
  if (apiLines.length > 0) {
    blocks.push([envSection("GraphQL API"), ...apiLines].join("\n"))
  }

  return `${blocks.join("\n\n")}\n`
}

/**
 * Generate src/env.ts content from plan's envSchema.
 */
export function generateEnvTs(plan: Plan): string {
  const baseEntries: Record<string, string> = {
    API_LOGGER:
      'zodEnum(["debug", "info", "warn", "error", "silent"]).default("warn")',
    API_PORT: "coerce.number().default(4000)",
    NODE_ENV:
      'zodEnum(["development", "production", "test"]).default("development")',
  }

  const allEntries = { ...baseEntries, ...plan.envSchema }

  // Each server entry sits two levels deep (inside `server: {` inside
  // `createEnv({`), i.e. 4 spaces.
  const serverLines = Object.entries(allEntries)
    .toSorted(([a], [b]) => compareCodeUnits(a, b))
    .map(([key, schema]) => `    ${key}: ${schema},`)

  // Build line-by-line with explicit indentation (no dedent, which mis-handles
  // interpolated multi-line blocks).
  const lines = [
    `/* eslint-disable no-restricted-properties */`,
    `import { createEnv } from "@t3-oss/env-core"`,
    `import { coerce, string, enum as zodEnum } from "zod"`,
    ``,
    `export const env = createEnv({`,
    `  runtimeEnv: process.env,`,
    `  server: {`,
    ...serverLines,
    `  },`,
    `  skipValidation:`,
    `    !!process.env.CI ||`,
    `    process.env.npm_lifecycle_event === "lint" ||`,
    `    process.env.npm_lifecycle_event === "test",`,
    `})`,
    ``,
  ]

  return lines.join("\n")
}

/**
 * Generate lakeql.config.ts content from plan's dataSources.
 */
export function generateLakeqlConfig(plan: Plan): string {
  // Each data source is serialized at indent depth 2 (inside `dataSources: {`).
  const dsEntries = Object.entries(plan.dataSources)
    .map(([name, ds]) => {
      // `adapter` stays the first key; the plan's adapter wins over an
      // `adapter` key inside `config`.
      const value: Record<string, TsValue> = Object.fromEntries([
        ["adapter", ds.adapter],
        ...Object.entries(ds.config).filter(([key]) => key !== "adapter"),
      ])
      return `    ${printKey(name)}: ${serializeTs(value, 2)},`
    })
    .join("\n")

  // Adapter imports, sorted by package for deterministic output.
  const adapterImports = plan.adapters
    .toSorted((a, b) => compareCodeUnits(a.package, b.package))
    .map(
      ({ definitionExport, package: pkg }) =>
        `import { ${definitionExport} } from ${JSON.stringify(pkg)}`
    )

  // `adapters: [...]` referencing the imported definitions, inline and
  // unquoted (they are identifiers, not string values).
  const adaptersArray = `[${plan.adapters
    .map((a) => a.definitionExport)
    .join(", ")}]`

  // Build line-by-line with explicit indentation (no dedent, which mis-handles
  // interpolated multi-line blocks).
  const lines = [
    `import { defineConfig } from "@lakeql/config"`,
    ...adapterImports,
    ``,
    `import { env } from "./src/env"`,
    `import { permissions } from "./src/permissions"`,
    ``,
    `export default defineConfig({`,
    `  sourcePath: "src",`,
    `  adapters: ${adaptersArray},`,
    `  dataSources: {`,
    dsEntries,
    `  },`,
    `  auth: { permissions },`,
    `})`,
    ``,
  ]

  return lines.join("\n")
}
