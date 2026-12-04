/**
 * Lists every workspace package and app with the facts that decide where an
 * oracle would pay off, ranked. It reads files and `git log`; it writes
 * nothing and calls no network. Run it from the repository root:
 *
 *   node .kiro/skills/oracle-survey/inventory.mts [--json] [--top <n>]
 *
 * The risk columns are leads for a probe, not findings: each is a pattern
 * search that found a real bug before, and each hit still needs to be read.
 */
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const ROOT = process.cwd()
const WORKSPACE_DIRS = ["apps", "packages", "tooling", "templates"]
const SOURCE_FILE = /\.(?:ts|tsx|mts)$/u
const SKIP_DIRS = new Set(["node_modules", "dist", ".turbo", ".next", "build"])

/** A pattern search over source files. A line matches when `test` does. */
interface Probe {
  id: string
  /** What a hit means, in one line. */
  lead: string
  test: RegExp
}

const PROBES: Probe[] = [
  {
    id: "dynamicKey",
    lead: "assignment with a dynamic key on a plain object: `__proto__` is lost or sets the prototype",
    test: /^\s*[A-Za-z_]\w*\[[A-Za-z_][\w.]*\]\s*=\s*[^=]/u,
  },
  {
    id: "sqlInterpolation",
    lead: "SQL text built with an interpolation in a template literal",
    test: /\bsql\s*[:=]\s*`[^`]*\$\{/iu,
  },
  {
    id: "rawSql",
    lead: "`sql.raw` with an interpolated value",
    test: /\bsql\.raw\(\s*`[^`]*\$\{/u,
  },
  {
    id: "dateFromInput",
    lead: "`new Date(x)` on a value from a variable: zone-less and rolled-over inputs",
    test: /new Date\(\s*(?:String\()?[a-z]\w*(?:\.\w+)*\s*\)/u,
  },
  {
    id: "regexFromInput",
    lead: "`new RegExp` from a variable",
    test: /new RegExp\(\s*[a-z]/u,
  },
  {
    id: "pathFromValue",
    lead: "object-store path or key built from `String(value)`",
    test: /`[^`]*[\w}]=\$\{String\([^`]*`/u,
  },
]

interface Row {
  name: string
  dir: string
  loc: number
  uiLoc: number
  tests: number
  propertyTests: number
  oracles: number
  hasOracleDep: boolean
  hot: string[]
  hits: Record<string, number>
  score: number
}

function walk(dir: string, visit: (file: string) => void): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue
    }
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full, visit)
    } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      visit(full)
    }
  }
}

/** Every source file under `dir`, or none when `dir` is missing. */
function collect(dir: string): string[] {
  const files: string[] = []
  if (exists(dir)) {
    walk(dir, (file) => files.push(file))
  }
  return files
}

function exists(target: string): boolean {
  try {
    return statSync(target).isDirectory()
  } catch {
    return false
  }
}

function git(args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: ROOT,
      encoding: "utf-8",
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch {
    return ""
  }
}

/** The files that fix commits changed most often, by directory. */
function fixCounts(): Map<string, number> {
  const counts = new Map<string, number>()
  const log = git(["log", "-i", "--grep=fix", "--name-only", "--format="])
  for (const file of log.split("\n")) {
    if (file !== "" && SOURCE_FILE.test(file) && !file.includes(".test.")) {
      counts.set(file, (counts.get(file) ?? 0) + 1)
    }
  }
  return counts
}

function inspect(dir: string, fixes: Map<string, number>): Row | undefined {
  let manifest: {
    name?: string
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  try {
    manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf-8"))
  } catch {
    return undefined
  }
  const rel = path.relative(ROOT, dir)
  const hits: Record<string, number> = Object.fromEntries(
    PROBES.map((probe) => [probe.id, 0])
  )
  let loc = 0
  let uiLoc = 0
  for (const file of collect(path.join(dir, "src"))) {
    const lines = readFileSync(file, "utf-8").split("\n")
    if (file.endsWith(".tsx")) {
      uiLoc += lines.length
    } else {
      loc += lines.length
    }
    for (const line of lines) {
      if (/^\s*(?:\/\/|\*|\/\*)/u.test(line)) {
        continue
      }
      for (const probe of PROBES) {
        if (probe.test.test(line)) {
          hits[probe.id] = (hits[probe.id] ?? 0) + 1
        }
      }
    }
  }
  let tests = 0
  let propertyTests = 0
  let oracles = 0
  const testFiles = ["tests", "test", "src"].flatMap((sub) =>
    collect(path.join(dir, sub)).filter((file) =>
      /\.(?:test|spec)\.(?:ts|tsx|mts)$/u.test(file)
    )
  )
  for (const file of testFiles) {
    tests += 1
    const text = readFileSync(file, "utf-8")
    if (text.includes("oracleProperty(")) {
      oracles += 1
    } else if (text.includes("fast-check")) {
      propertyTests += 1
    }
  }
  const hot = [...fixes.entries()]
    .filter(([file]) => file.startsWith(`${rel}/src/`))
    .toSorted((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([file, count]) => `${path.relative(`${rel}/src`, file)} (${count})`)
  const hasOracleDep = Boolean(
    manifest.devDependencies?.["@tanstack/oracles"] ??
    manifest.dependencies?.["@tanstack/oracles"]
  )
  const hitTotal = Object.values(hits).reduce((sum, count) => sum + count, 0)
  const fixTotal = [...fixes.entries()]
    .filter(([file]) => file.startsWith(`${rel}/src/`))
    .reduce((sum, [, count]) => sum + count, 0)
  // Where an oracle pays off: logic that is big and fixed often, and has risky
  // patterns. UI code (.tsx) does not count towards size. A package that
  // already has an oracle counts a third. A workspace that is mostly UI counts a third as well: its logic is glue.
  const uiHeavy = uiLoc > loc
  const raw = loc / 500 + hitTotal * 2 + fixTotal * 0.5
  const discount = (oracles > 0 ? 3 : 1) * (uiHeavy ? 3 : 1)
  return {
    name: manifest.name ?? rel,
    dir: rel,
    loc,
    uiLoc,
    tests,
    propertyTests,
    oracles,
    hasOracleDep,
    hot,
    hits,
    score: Math.round(raw / discount),
  }
}

function render(rows: Row[]): string {
  const probeIds = PROBES.map((probe) => probe.id)
  const header = [
    "#",
    "workspace",
    "logic lines",
    "ui lines",
    "tests",
    "property",
    "oracles",
    ...probeIds,
    "hot files (fix commits)",
    "score",
  ]
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
  ]
  for (const [index, row] of rows.entries()) {
    lines.push(
      `| ${[
        index + 1,
        row.dir,
        row.loc,
        row.uiLoc,
        row.tests,
        row.propertyTests,
        row.oracles,
        ...probeIds.map((id) => row.hits[id] ?? 0),
        row.hot.join(", ") || "-",
        row.score,
      ].join(" | ")} |`
    )
  }
  const legend = PROBES.map((probe) => `- \`${probe.id}\`: ${probe.lead}`)
  return [
    "# Oracle inventory",
    "",
    ...lines,
    "",
    "`logic lines` excludes `.tsx`, which does not count towards the score. Columns after `oracles` count lines that match a pattern. They are leads to probe, not findings.",
    "",
    ...legend,
    "",
    "`property` counts test files that use fast-check; `oracles` counts files with `oracleProperty(`. A workspace that already has an oracle, or has more `.tsx` than logic lines, scores a third (both: a ninth).",
    "",
  ].join("\n")
}

function main(): void {
  const args = process.argv.slice(2)
  const json = args.includes("--json")
  const topIndex = args.indexOf("--top")
  const top = topIndex === -1 ? Infinity : Number(args[topIndex + 1])
  const fixes = fixCounts()
  const rows: Row[] = []
  for (const group of WORKSPACE_DIRS) {
    if (!exists(path.join(ROOT, group))) {
      continue
    }
    for (const entry of readdirSync(path.join(ROOT, group), {
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) {
        const row = inspect(path.join(ROOT, group, entry.name), fixes)
        if (row !== undefined) {
          rows.push(row)
        }
      }
    }
  }
  const ranked = rows.toSorted((a, b) => b.score - a.score).slice(0, top)
  process.stdout.write(
    json ? `${JSON.stringify(ranked, null, 2)}\n` : render(ranked)
  )
}

main()
