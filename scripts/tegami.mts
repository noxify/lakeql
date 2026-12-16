import { execFileSync } from "node:child_process"

import { tegami } from "tegami"
import { runCli } from "tegami/cli"
import { github } from "tegami/plugins/github"

interface ReleaseLine {
  /** npm dist-tag. Only the current stable line may claim `latest`. */
  distTag: string
  /** Prerelease identifier, omitted on stable lines. */
  prerelease?: string
  /**
   * Whether all published `@lakeql/*` packages bump together on this line.
   * Only the line that develops the next major needs it; a stable line
   * versions each package on its own.
   */
  syncBump: boolean
  /**
   * Title of the line's Version Packages pull request and commit, so a stable
   * release and a prerelease are distinguishable in the pull request list and
   * in the history.
   */
  versionTitle: string
}

// The release logic stays identical on every release branch; `packages` follows the workspace of its branch.
// @link https://tegami.fuma-nama.dev/multi-version
const lines: Record<string, ReleaseLine> = {
  main: {
    distTag: "latest",
    syncBump: false,
    versionTitle: "Version Packages",
  },
  canary: {
    distTag: "canary",
    prerelease: "canary",
    syncBump: true,
    versionTitle: "Version Packages Canary",
  },
}

/* oxlint-disable eslint/no-restricted-properties -- config script runs before any validated env exists */
function releaseBranch(): string {
  // `pull_request` events check out a merge ref, so the line is the PR base.
  if (process.env.GITHUB_BASE_REF) {
    return process.env.GITHUB_BASE_REF
  }
  if (process.env.GITHUB_REF_NAME) {
    return process.env.GITHUB_REF_NAME
  }

  return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
    encoding: "utf-8",
  }).trim()
}

// Commands that version or publish must run on a release line. Every other
// command (changelog prompt, `pr preview`, `pr comment`) falls back to the
// integration line, so feature branches and stacked pull requests keep working.
const releaseCommands = new Set([
  "version",
  "ci",
  "check-publish",
  "publish",
  "cleanup",
])
const fallbackLine = "canary"

const branch = releaseBranch()
const [command] = process.argv.slice(2)
let lineName: string | undefined = fallbackLine
if (Object.hasOwn(lines, branch)) {
  lineName = branch
} else if (command !== undefined && releaseCommands.has(command)) {
  lineName = undefined
}
const line = lineName === undefined ? undefined : lines[lineName]

if (lineName === undefined || !line) {
  throw new Error(
    `"${branch}" is not a release line. Add it to \`lines\` in scripts/tegami.mts.`
  )
}

const paper = tegami({
  npm: {
    updateLockFile: true,
  },
  // The group holds all published @lakeql/* packages. Whether they bump
  // together is a per-line setting (see `lines`).
  groups: {
    lakeql: {
      prerelease: line.prerelease,
      npm: { distTag: line.distTag },
      syncBump: line.syncBump,
    },
  },
  packages: {
    "@lakeql/adapter-clickhouse": { group: "lakeql" },
    "@lakeql/adapter-fabric": { group: "lakeql" },
    "@lakeql/adapter-trino": { group: "lakeql" },
    "@lakeql/api": { group: "lakeql" },
    "@lakeql/cli": { group: "lakeql" },
    "@lakeql/column-parser": { group: "lakeql" },
    "@lakeql/config": { group: "lakeql" },
    "@lakeql/create-app": { group: "lakeql" },
    "@lakeql/datasource": { group: "lakeql" },
    "@lakeql/endpoint": { group: "lakeql" },
    "@lakeql/fabric-client": { group: "lakeql" },
    "@lakeql/file-generator": { group: "lakeql" },
    "@lakeql/helpers": { group: "lakeql" },
    "@lakeql/logger": { group: "lakeql" },
    "@lakeql/parquet": { group: "lakeql" },
    "@lakeql/query-builder": { group: "lakeql" },
    "@lakeql/response-transformer": { group: "lakeql" },
    "@lakeql/scaffold": { group: "lakeql" },
    "@lakeql/schema-generator": { group: "lakeql" },
    "@lakeql/sql-read-strategy": { group: "lakeql" },
    "@lakeql/storage": { group: "lakeql" },
    "@lakeql/studio": { group: "lakeql" },
    "@lakeql/trino-client": { group: "lakeql" },
  },
  plugins: [
    github({
      repo: "noxify/lakeql",
      versionPr: {
        base: lineName,
        branch: `tegami/version-packages-${lineName}`,
        // Only the title is set; Tegami keeps its default body.
        create: () => ({ title: line.versionTitle }),
        // The version commit gets the same title. The lock-file update commit
        // keeps Tegami's default message.
        commit: (opts) =>
          opts.type === "version-packages"
            ? { title: line.versionTitle }
            : undefined,
      },
    }),
  ],
})
await runCli(paper)
