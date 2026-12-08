/**
 * Operations and Plan system for declarative project scaffolding.
 * Features emit Ops, which are reduced into a Plan that builders consume.
 */

import { deepmergeCustom } from "deepmerge-ts"

import type { TsValue } from "./ts-serializer"
import { isCodeValue } from "./ts-serializer"

/**
 * Deep merge that keeps `expr()` and `comment()` values whole; the later one
 * wins. Arrays are concatenated, not deduplicated, so merging the same array
 * twice repeats its items.
 */
const mergeConfig = deepmergeCustom({
  mergeRecords: (values, utils, meta) =>
    values.some(isCodeValue)
      ? values.at(-1)
      : utils.defaultMergeFunctions.mergeRecords(values, utils, meta),
})

// === Operation types ===

export interface AddDataSourceOp {
  type: "addDataSource"
  /** Key in the dataSources object (e.g. "trino") */
  name: string
  /** Adapter identifier (e.g. "trino") */
  adapter: string
  /** Structured config object (uses expr() for code references) */
  config: Record<string, TsValue>
  /**
   * How to handle existing entries: "replace" or "deep" merge (default:
   * "deep"). A deep merge concatenates arrays and does not deduplicate them.
   */
  merge?: "replace" | "deep"
}

export interface AddEnvVarsOp {
  type: "addEnvVars"
  /** Key-value pairs for .env.example */
  vars: Record<string, string>
  /**
   * Human-readable section label for `.env.example` grouping (e.g.
   * "Authentication", "Trino"). Vars without a group fall into a default
   * "General" section. Groups appear in the order they are first emitted.
   */
  group?: string
}

export interface AddEnvSchemaOp {
  type: "addEnvSchema"
  /** Key → Zod schema string for src/env.ts */
  schema: Record<string, string>
}

export interface AddDepsOp {
  type: "addDeps"
  /** Package name → version range */
  deps: Record<string, string>
  /** If true, add to devDependencies instead */
  dev?: boolean
}

export interface AddFileOp {
  type: "addFile"
  /** Relative path from project root (e.g. "src/auth.ts") */
  path: string
  /** File content */
  content: string
}

export interface AddAdapterOp {
  type: "addAdapter"
  /** Adapter package to import the definition from (e.g. "@lakeql/adapter-trino"). */
  package: string
  /** Name of the `AdapterDefinition` export to register (e.g. "trinoAdapterDefinition"). */
  definitionExport: string
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/u
// eslint-disable-next-line no-control-regex
const UNSAFE_PACKAGE = /["'`\\\u0000-\u001F\u007F]/u
function assertAdapterOp(op: AddAdapterOp): void {
  if (!IDENTIFIER.test(op.definitionExport)) {
    throw new Error(
      `addAdapter: definitionExport ${JSON.stringify(op.definitionExport)} is not a valid JavaScript identifier.`
    )
  }
  if (op.package === "" || UNSAFE_PACKAGE.test(op.package)) {
    throw new Error(
      `addAdapter: package ${JSON.stringify(op.package)} must not be empty or contain quotes, backslashes or control characters.`
    )
  }
}
export type Op =
  | AddDataSourceOp
  | AddEnvVarsOp
  | AddEnvSchemaOp
  | AddDepsOp
  | AddFileOp
  | AddAdapterOp

// === Plan ===

export interface Plan {
  dataSources: Record<
    string,
    { adapter: string; config: Record<string, TsValue> }
  >
  /** Adapter definitions to register in `defineConfig`, in insertion order. */
  adapters: { package: string; definitionExport: string }[]
  /**
   * Env vars for `.env.example`, grouped into labelled sections in the order
   * the groups are first emitted (auth, then data sources by selection order).
   */
  envGroups: { group: string; vars: Record<string, string> }[]
  envSchema: Record<string, string>
  deps: Record<string, string>
  devDeps: Record<string, string>
  /** Additional files to write (path → content) */
  files: Record<string, string>
}

export function createPlan(): Plan {
  return {
    adapters: [],
    dataSources: {},
    deps: {},
    devDeps: {},
    envGroups: [],
    envSchema: {},
    files: {},
  }
}

// === Apply ===

/** Defines `key` as an own data property, also for `__proto__`. */
function setOwn<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  })
}

/** Defines every entry of `source` as an own property of `target`. */
function assignOwn<T>(
  target: Record<string, T>,
  source: Record<string, T>
): void {
  for (const [key, value] of Object.entries(source)) {
    setOwn(target, key, value)
  }
}

export function applyOp(plan: Plan, op: Op): Plan {
  switch (op.type) {
    case "addDataSource": {
      const prev = Object.hasOwn(plan.dataSources, op.name)
        ? plan.dataSources[op.name]
        : undefined
      const next = { adapter: op.adapter, config: op.config }

      if (prev) {
        if (prev.adapter !== op.adapter) {
          throw new Error(
            `DataSource "${op.name}" already uses "${prev.adapter}", cannot change to "${op.adapter}".`
          )
        }
        setOwn(
          plan.dataSources,
          op.name,
          op.merge === "replace"
            ? next
            : {
                adapter: prev.adapter,
                config: mergeConfig(prev.config, op.config),
              }
        )
      } else {
        setOwn(plan.dataSources, op.name, next)
      }
      break
    }
    case "addEnvVars": {
      const group = op.group ?? "General"
      const existing = plan.envGroups.find((g) => g.group === group)
      if (existing) {
        assignOwn(existing.vars, op.vars)
      } else {
        plan.envGroups.push({ group, vars: { ...op.vars } })
      }
      break
    }
    case "addEnvSchema": {
      assignOwn(plan.envSchema, op.schema)
      break
    }
    case "addDeps": {
      assignOwn(op.dev ? plan.devDeps : plan.deps, op.deps)
      break
    }
    case "addFile": {
      setOwn(plan.files, op.path, op.content)
      break
    }
    case "addAdapter": {
      assertAdapterOp(op)
      const existing = plan.adapters.find(
        (a) => a.definitionExport === op.definitionExport
      )
      if (existing && existing.package !== op.package) {
        throw new Error(
          `addAdapter: export "${op.definitionExport}" is already registered from "${existing.package}", cannot also import it from "${op.package}".`
        )
      }
      if (!existing) {
        plan.adapters.push({
          package: op.package,
          definitionExport: op.definitionExport,
        })
      }
      break
    }
    default: {
      break
    }
  }
  return plan
}

/**
 * Reduce an array of Ops into a Plan.
 */
export function buildPlan(ops: Op[]): Plan {
  let plan = createPlan()
  for (const op of ops) {
    plan = applyOp(plan, op)
  }
  return plan
}
