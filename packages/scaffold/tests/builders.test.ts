import { describe, expect, it } from "vitest"

import { generateLakeqlConfig } from "../src/builders"
import { buildPlan } from "../src/ops"

describe("generateLakeqlConfig data source adapter", () => {
  it("lets the plan's adapter win over an adapter key in config", () => {
    const plan = buildPlan([
      {
        type: "addDataSource",
        name: "trino",
        adapter: "trino",
        config: { adapter: "evil", host: "h" },
      },
    ])
    const out = generateLakeqlConfig(plan)
    expect(out).toContain('adapter: "trino"')
    expect(out).not.toContain("evil")
    expect(out).toContain('host: "h"')
  })
})
