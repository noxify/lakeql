import { describe, expect, it } from "vitest"

import { collectTable, createConcurrencyOption } from "@/options"

function parseConcurrency(value: string) {
  const option = createConcurrencyOption()
  return option.parseArg?.(value, undefined)
}

describe("--concurrency", () => {
  it.each(["1", "8", "16", "100"])("accepts %s", (value) => {
    expect(parseConcurrency(value)).toBe(Number(value))
  })

  it.each([
    "1.9",
    "0x10",
    "1e3",
    " 5 ",
    "9007199254740993",
    "0",
    "01",
    "+5",
    "-1",
    "0.5",
    "3abc",
    "Infinity",
    "",
  ])("rejects %j", (value) => {
    expect(() => parseConcurrency(value)).toThrow("positive integer")
  })

  it("rejects a value above the safe integer range", () => {
    expect(() => parseConcurrency("9007199254740993")).toThrow(
      "positive integer"
    )
  })
})

describe(collectTable, () => {
  it("appends distinct tables", () => {
    expect(collectTable("b", collectTable("a", []))).toStrictEqual(["a", "b"])
  })

  it("rejects a repeated table", () => {
    expect(() => collectTable("a", ["a", "b"])).toThrow(
      '"a" is given more than once'
    )
  })
})
