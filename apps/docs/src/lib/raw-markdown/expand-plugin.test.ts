import { describe, expect, it } from "vitest"

import { runPipeline } from "./pipeline"

// The page renders each <Step> as an <h3> with its number in the gutter. The
// raw Markdown keeps that structure as numbered level-3 headings.
describe("Steps in raw Markdown", () => {
  it("turns each Step into a numbered level-3 heading and keeps the bodies", async () => {
    const markdown = await runPipeline(
      [
        "<Steps>",
        "",
        "<Step>Create a module</Step>",
        "",
        "Put the fields in `src/fields.ts`.",
        "",
        "<Step>Import the module</Step>",
        "",
        "Import it before the server starts.",
        "",
        "</Steps>",
        "",
      ].join("\n")
    )

    expect(markdown).toContain("### 1. Create a module")
    expect(markdown).toContain("### 2. Import the module")
    expect(markdown).toContain("Put the fields in `src/fields.ts`.")
    expect(markdown).not.toMatch(/<\/?Steps?>/u)
  })

  it("keeps inline formatting in a step title", async () => {
    const markdown = await runPipeline(
      ["<Steps>", "", "<Step>Run `pull`</Step>", "", "</Steps>", ""].join("\n")
    )

    expect(markdown).toContain("### 1. Run `pull`")
  })

  it("numbers each Steps block on its own", async () => {
    const markdown = await runPipeline(
      [
        "<Steps>",
        "",
        "<Step>First</Step>",
        "",
        "</Steps>",
        "",
        "Between.",
        "",
        "<Steps>",
        "",
        "<Step>Again first</Step>",
        "",
        "</Steps>",
        "",
      ].join("\n")
    )

    expect(markdown).toContain("### 1. First")
    expect(markdown).toContain("### 1. Again first")
  })
})
