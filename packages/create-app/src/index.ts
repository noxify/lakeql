#!/usr/bin/env node
/* eslint-disable no-console */
import { existsSync, mkdirSync } from "node:fs"
import path from "node:path"

import { cancel, intro, note, outro } from "@clack/prompts"
import pc from "picocolors"
import terminalLink from "terminal-link"

import { buildCreateAppCommandStructure } from "./command-metadata"
import { exitOnDuplicateValues } from "./materialize"
import {
  promptAdapters,
  promptDataSourceNames,
  resolveAdaptersFromFlag,
  resolveDsNamesFromFlag,
} from "./prompts/adapters"
import { promptAuthStrategy, resolveAuthFromFlag } from "./prompts/auth"
import {
  promptInstallDeps,
  selectPackageManager,
  validatePackageManager,
} from "./prompts/install"
import { promptProjectName, validateProjectName } from "./prompts/project-name"
import { executeTasks } from "./runtime/execute-tasks"
import {
  invocationCwd,
  resolveLocalTemplateDir,
  resolveTargetDir,
} from "./runtime/local-template"

// === Gather user input (prompts or flags) ===

async function gatherConfig(
  argProjectName: string | undefined,
  opts: {
    adapters?: string
    auth?: string
    dsNames?: string
    install: boolean
    packageManager?: string
    pm?: string
  },
  localMode: boolean
) {
  const projectName = argProjectName || (await promptProjectName())
  if (argProjectName) {
    validateProjectName(projectName)
  }

  const cliAdapters = opts.adapters?.split(",")
  const selectedAdapters = cliAdapters
    ? resolveAdaptersFromFlag(cliAdapters)
    : await promptAdapters()

  const cliDsNames = opts.dsNames?.split(",")
  const dsNames = cliDsNames
    ? resolveDsNamesFromFlag(selectedAdapters, cliDsNames)
    : await promptDataSourceNames(selectedAdapters)

  exitOnDuplicateValues(dsNames)

  const authStrategy = opts.auth
    ? resolveAuthFromFlag(opts.auth)
    : await promptAuthStrategy()

  // In local mode the surrounding monorepo owns installation, so the generated
  // project is never installed in isolation. Skip the install/package-manager
  // prompts entirely instead of asking questions whose answers are unused.
  // The package manager is only used to render the next-steps hints; a local
  // monorepo is driven by pnpm, so report that rather than a generic npm.
  if (localMode) {
    return {
      authStrategy,
      dsNames,
      installDeps: false,
      packageManager: "pnpm",
      projectName,
      selectedAdapters,
    }
  }

  const cliPackageManager = opts.packageManager
  let installDeps = opts.install
  if (opts.install && !cliPackageManager) {
    installDeps = await promptInstallDeps()
  }

  const packageManager =
    installDeps && cliPackageManager
      ? validatePackageManager(cliPackageManager)
      : installDeps
        ? await selectPackageManager()
        : "npm"

  return {
    authStrategy,
    dsNames,
    installDeps,
    packageManager,
    projectName,
    selectedAdapters,
  }
}

// === CLI Program ===

const program = buildCreateAppCommandStructure().action(
  async (argProjectName, opts) => {
    const quietMode = opts.quiet ?? false
    const dryRun = opts.dryRun ?? false

    if (quietMode) {
      console.clear = () => null
      console.log = () => null
      console.warn = () => null
    } else {
      console.clear()
      intro(pc.bgCyan(pc.black(" create-lakeql-app ")))
    }

    let localTemplateDir: string | undefined
    try {
      localTemplateDir = resolveLocalTemplateDir(opts.local)
    } catch (error) {
      cancel(error instanceof Error ? error.message : String(error))
      return process.exit(1)
    }
    const localMode = localTemplateDir !== undefined

    const config = await gatherConfig(argProjectName, opts, localMode)
    const targetDir = resolveTargetDir(opts.targetDir, config.projectName)
    const displayPath = path.relative(invocationCwd(), targetDir) || "."

    if (existsSync(targetDir)) {
      cancel(`Directory ${displayPath} already exists`)
      return process.exit(1)
    }

    // A dry run must not touch disk, not even to create the target directory.
    if (!dryRun) {
      mkdirSync(targetDir, { recursive: true })
    }

    try {
      await executeTasks({
        adapters: config.selectedAdapters,
        authStrategy: config.authStrategy,
        dsNames: config.dsNames,
        dryRun,
        installDeps: config.installDeps,
        localTemplateDir,
        packageManager: config.packageManager,
        projectName: config.projectName,
        targetDir,
      })
    } catch (error) {
      // The @clack/prompts task spinner reports a generic "Something went
      // wrong" and discards the underlying cause. Surface the real error so
      // failures (e.g. a missing local template dir) are actionable.
      const message = error instanceof Error ? error.message : String(error)
      cancel(`Scaffolding failed: ${message}`)
      return process.exit(1)
    }

    if (!quietMode) {
      // In local mode the monorepo root owns installation, so the install
      // step runs there (not inside the generated project).
      const installStep = localMode
        ? [`${config.packageManager} install  # from the monorepo root`]
        : config.installDeps
          ? []
          : [`${config.packageManager} install`]

      const nextSteps = [
        ...installStep,
        `cd ${displayPath}`,
        "cp .env.example .env",
        `${config.packageManager} run cli pull --source-path ./src`,
        `${config.packageManager} run dev`,
      ].join("\n")

      note(
        `${pc.green(dryRun ? "Would create" : "Created")} ${displayPath}\nAdapters: ${config.selectedAdapters.map((a) => a.label).join(", ")}`,
        "Done"
      )
      note(nextSteps, "Next steps")
      note(
        [
          terminalLink("Repository", "https://github.com/noxify/lakeql"),
          terminalLink("Documentation", "https://lakeql.dev/docs"),
        ].join("\n"),
        "Learn more"
      )
      outro(pc.green("Happy building!"))
    }
  }
)

program.parse()
