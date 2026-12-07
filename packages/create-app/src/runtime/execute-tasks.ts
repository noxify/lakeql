/* eslint-disable no-console */
import { note, tasks } from "@clack/prompts"
import { buildPlan, materializeFiles } from "@lakeql/scaffold"

import type { AdapterDefinition } from "../features/adapters"
import { opsForAdapters } from "../features/adapters"
import { opsForAuth } from "../features/auth"
import { allowsExoticSubdeps, installDependencies } from "./dependencies"
import { updatePackageJson } from "./package-json"
import { downloadTemplate } from "./template"

/**
 * Runs the scaffolding steps for a new project. With `dryRun` set, nothing is
 * written: the template is not copied, `package.json` is not rewritten, no
 * install runs and generated files are only reported.
 */
export async function executeTasks(opts: {
  adapters: AdapterDefinition[]
  authStrategy: string
  dsNames: Record<string, string>
  dryRun: boolean
  installDeps: boolean
  localTemplateDir?: string
  packageManager: string
  projectName: string
  targetDir: string
}) {
  // Auth ops first so the Authentication section leads the generated
  // .env.example; adapters follow in selection order. Ordering is irrelevant
  // for the keyed deps/dataSources/adapters maps.
  const plan = buildPlan([
    ...opsForAuth(opts.authStrategy),
    ...opsForAdapters(opts.adapters, opts.dsNames),
  ])

  const localMode = opts.localTemplateDir !== undefined

  // Surface the relaxed install setting rather than applying it silently.
  // Only a pnpm install of a pkg.pr.new preview build opts out of pnpm's
  // exotic-subdependency block (see allowsExoticSubdeps); released scaffolds
  // never hit this path.
  if (
    opts.installDeps &&
    !opts.dryRun &&
    !localMode &&
    allowsExoticSubdeps(opts.packageManager)
  ) {
    note(
      [
        "This is a pkg.pr.new preview build, so the generated project pins its",
        "@lakeql/* dependencies (and their transitive @lakeql/* deps) to",
        "pkg.pr.new URLs. The generated pnpm-workspace.yaml sets",
        "`blockExoticSubdeps: false` so pnpm resolves those URL subdependencies",
        "on install and on every later pnpm command. Released scaffolds resolve",
        "from npm and never set this.",
      ].join(" "),
      "Preview build"
    )
  }

  let unpinned: string[] = []

  await tasks([
    {
      enabled: !opts.dryRun,
      title: localMode ? "Copying local template" : "Downloading template",
      task: async () => {
        await downloadTemplate(opts.targetDir, opts.localTemplateDir)
        return localMode ? "Template copied" : "Template downloaded"
      },
    },
    {
      enabled: !opts.dryRun,
      title: "Configuring package.json",
      task: async () => {
        unpinned = await updatePackageJson(
          opts.targetDir,
          opts.projectName,
          plan.deps,
          plan.devDeps,
          localMode
        )
        return "Dependencies configured"
      },
    },
    {
      title: opts.dryRun
        ? "Previewing generated files (dry run)"
        : "Generating project files",
      task: () => {
        materializeFiles(
          opts.targetDir,
          plan,
          opts.dryRun ? "dry-run" : "write"
        )
        return opts.dryRun ? "Nothing written" : "Files generated"
      },
    },
    {
      enabled: opts.installDeps && !opts.dryRun,
      title: localMode
        ? "Skipping install (local monorepo owns dependencies)"
        : `Installing dependencies with ${opts.packageManager}`,
      task: async () => {
        await installDependencies(
          opts.targetDir,
          opts.packageManager,
          localMode
        )
        return localMode
          ? "Install skipped (run install from the monorepo root)"
          : "Dependencies installed"
      },
    },
  ])

  if (unpinned.length > 0) {
    console.warn(
      `Could not look up the latest version of ${unpinned.join(", ")}. They are set to "*", so nothing is pinned. Pin them in package.json before you deploy.`
    )
  }
}
