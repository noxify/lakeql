import { describe, expect, it } from "vitest"

import { CliError, isPromptAbortError } from "@/errors"

function promptAbortError() {
  // Same shape @topcli/prompts throws when a prompt's AbortSignal fires.
  const error = new Error("Prompt aborted")
  error.name = "AbortError"
  return error
}

describe(isPromptAbortError, () => {
  it("matches the abort error the prompt library throws", () => {
    expect(isPromptAbortError(promptAbortError())).toBeTruthy()
  })

  it.each([
    [
      "bulk failure naming a canceled table",
      "Failed items:\n  - canceled_orders",
    ],
    [
      "bulk failure naming an interrupted table",
      "Failed items:\n  - interrupted_jobs",
    ],
    ["fetch timeout text", "This operation was aborted"],
    ["remote query error", "Query failed: transaction aborted"],
    ["cancelled text", "request cancelled"],
  ])("does not match free text: %s", (_label, message) => {
    expect(isPromptAbortError(new Error(message))).toBeFalsy()
    expect(
      isPromptAbortError(new CliError("Failed.", { cause: new Error(message) }))
    ).toBeFalsy()
  })

  it("does not match a fetch AbortError with a different message", () => {
    const error = new Error("This operation was aborted")
    error.name = "AbortError"
    expect(isPromptAbortError(error)).toBeFalsy()
  })

  it("does not match by code alone", () => {
    expect(
      isPromptAbortError(Object.assign(new Error("x"), { code: "ABORT_ERR" }))
    ).toBeFalsy()
  })

  it("does not match non-errors", () => {
    expect(isPromptAbortError("Prompt aborted")).toBeFalsy()
    expect(isPromptAbortError(null)).toBeFalsy()
  })
})
