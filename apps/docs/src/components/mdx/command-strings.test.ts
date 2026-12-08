import { describe, expect, it } from "vitest"

import { buildExecCommand } from "./command-strings"

describe(buildExecCommand, () => {
  it("rewrites the bare binary to the scoped package for one-off runs", () => {
    expect(buildExecCommand("pnpm", "oneoff", "lakeql-cli")).toBe(
      "pnpm dlx @lakeql/cli"
    )
    expect(
      buildExecCommand("npm", "oneoff", "lakeql-cli pull --env .env")
    ).toBe("npx @lakeql/cli pull --env .env")
  })

  it("keeps the binary name for local runs", () => {
    expect(buildExecCommand("pnpm", "local", "lakeql-cli pull")).toBe(
      "pnpm lakeql-cli pull"
    )
  })

  it("does not rewrite a different binary that shares the prefix", () => {
    expect(buildExecCommand("pnpm", "oneoff", "lakeql-cli-extra x")).toBe(
      "pnpm dlx lakeql-cli-extra x"
    )
  })
})
