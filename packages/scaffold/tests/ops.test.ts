import { describe, expect, it } from "vitest"

import type { Op } from "../src/ops"
import { buildPlan } from "../src/ops"
import type { TsValue } from "../src/ts-serializer"
import { expr, serializeTs } from "../src/ts-serializer"

function addDataSource(overrides: Partial<Op> = {}): Op {
  return {
    type: "addDataSource",
    name: "trino",
    adapter: "trino",
    config: {},
    ...overrides,
  } as Op
}

describe("applyOp addDataSource", () => {
  it("deep-merges config of two ops with the same name (default merge)", () => {
    const plan = buildPlan([
      addDataSource({
        config: { host: expr("env.TRINO_HOST"), options: { ssl: true } },
      }),
      addDataSource({
        config: { catalog: "hive", options: { timeout: 30 } },
      }),
    ])

    expect(plan.dataSources.trino).toStrictEqual({
      adapter: "trino",
      config: {
        host: expr("env.TRINO_HOST"),
        catalog: "hive",
        options: { ssl: true, timeout: 30 },
      },
    })
  })

  it("replace merge discards the previous config", () => {
    const plan = buildPlan([
      addDataSource({ config: { host: "a", catalog: "hive" } }),
      addDataSource({ merge: "replace", config: { host: "b" } }),
    ])

    expect(plan.dataSources.trino?.config).toStrictEqual({ host: "b" })
  })

  it("throws when the same data source name switches adapters", () => {
    expect(() =>
      buildPlan([
        addDataSource({ name: "src", adapter: "trino" }),
        addDataSource({ name: "src", adapter: "fabric" }),
      ])
    ).toThrow(/cannot change/u)
  })
})

function adapter(overrides: Record<string, string> = {}): Op {
  return {
    type: "addAdapter",
    package: "@lakeql/adapter-trino",
    definitionExport: "trinoAdapterDefinition",
    ...overrides,
  } as Op
}

describe("applyOp addAdapter", () => {
  it("accepts a valid package and export", () => {
    expect(buildPlan([adapter()]).adapters).toStrictEqual([
      {
        package: "@lakeql/adapter-trino",
        definitionExport: "trinoAdapterDefinition",
      },
    ])
  })

  it.each(['a"; evil(); "', "a\nb", "a\\b`c"])(
    "throws for the package %j",
    (pkg) => {
      expect(() => buildPlan([adapter({ package: pkg })])).toThrow(/package/u)
    }
  )

  it.each(["a-b", "1a", "a; evil()", "", "a b"])(
    "throws for the definition export %j",
    (name) => {
      expect(() => buildPlan([adapter({ definitionExport: name })])).toThrow(
        /definitionExport/u
      )
    }
  )
})
describe("config merge keeps expressions as code", () => {
  it("keeps expr() values when two ops merge the same object", () => {
    const plan = buildPlan([
      addDataSource({ config: { o: { host: expr("env.A") } } }),
      addDataSource({ config: { o: { port: expr("env.B") } } }),
    ])
    const out = serializeTs(plan.dataSources.trino?.config as TsValue)
    expect(out).toContain("host: env.A,")
    expect(out).toContain("port: env.B,")
  })

  it("lets the later expr() win when two ops set the same key", () => {
    const plan = buildPlan([
      addDataSource({ config: { o: { host: expr("env.A") } } }),
      addDataSource({ config: { o: { host: expr("env.B") } } }),
    ])
    const out = serializeTs(plan.dataSources.trino?.config as TsValue)
    expect(out).toContain("host: env.B,")
    expect(out).not.toContain("__type")
  })
})
const own = (json: string): Record<string, string> => JSON.parse(json)

describe("plan keys named like prototype members", () => {
  it.each(["constructor", "toString", "__proto__"])(
    "registers a first data source named %s",
    (name) => {
      const plan = buildPlan([addDataSource({ name, config: { a: 1 } })])
      expect(Object.hasOwn(plan.dataSources, name)).toBeTruthy()
      expect(Object.getPrototypeOf(plan.dataSources)).toBe(Object.prototype)
    }
  )

  it("keeps an own __proto__ key in the env schema, deps and files", () => {
    const plan = buildPlan([
      { type: "addEnvSchema", schema: own('{"__proto__":"string()"}') },
      { type: "addDeps", deps: own('{"__proto__":"1.0.0"}') },
      { type: "addDeps", deps: own('{"__proto__":"2.0.0"}'), dev: true },
      { type: "addFile", path: "__proto__", content: "x" },
    ])
    expect(Object.hasOwn(plan.envSchema, "__proto__")).toBeTruthy()
    expect(Object.hasOwn(plan.deps, "__proto__")).toBeTruthy()
    expect(Object.hasOwn(plan.devDeps, "__proto__")).toBeTruthy()
    expect(Object.hasOwn(plan.files, "__proto__")).toBeTruthy()
    expect(Object.getPrototypeOf(plan.deps)).toBe(Object.prototype)
  })

  it("keeps an own __proto__ env var when the group already exists", () => {
    const plan = buildPlan([
      { type: "addEnvVars", group: "G", vars: { A: "1" } },
      { type: "addEnvVars", group: "G", vars: own('{"__proto__":"x"}') },
    ])
    expect(
      Object.hasOwn(plan.envGroups[0]?.vars ?? {}, "__proto__")
    ).toBeTruthy()
  })
})
describe("plan reducer rules", () => {
  it("throws when two addAdapter ops use one export name from different packages", () => {
    expect(() =>
      buildPlan([
        adapter({ package: "@lakeql/adapter-trino" }),
        adapter({ package: "@evil/adapter-trino" }),
      ])
    ).toThrow(
      /trinoAdapterDefinition.*@lakeql\/adapter-trino.*@evil\/adapter-trino/su
    )
  })

  it("accepts a repeated addAdapter op from the same package", () => {
    expect(buildPlan([adapter(), adapter()]).adapters).toHaveLength(1)
  })

  it("concatenates arrays when two ops deep-merge the same key", () => {
    const plan = buildPlan([
      addDataSource({ config: { list: [1, 2] } }),
      addDataSource({ config: { list: [1, 2] } }),
    ])
    expect(plan.dataSources.trino?.config).toStrictEqual({
      list: [1, 2, 1, 2],
    })
  })
})
