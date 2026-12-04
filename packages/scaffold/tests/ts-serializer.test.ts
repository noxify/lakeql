import vm from "node:vm"

import { describe, expect, it } from "vitest"

import { comment, expr, serializeTs } from "../src/ts-serializer"

describe("serializeTs comments", () => {
  it("prints a comment in place of an object property, sorted by its key", () => {
    const out = serializeTs({
      adapter: "trino",
      connection: { host: expr("env.HOST") },
      impersonationResolver: comment([
        "Uncomment to impersonate:",
        "",
        "x: y,",
      ]),
    })

    expect(out).toBe(
      [
        "{",
        '  adapter: "trino",',
        "  connection: {",
        "    host: env.HOST,",
        "  },",
        "  // Uncomment to impersonate:",
        "  //",
        "  // x: y,",
        "}",
      ].join("\n")
    )
  })

  it("prints a comment between array items without a comma", () => {
    expect(serializeTs([1, comment(["two"]), 3])).toBe(
      ["[", "  1,", "  // two", "  3,", "]"].join("\n")
    )
  })

  it("prints a top-level comment", () => {
    expect(serializeTs(comment(["a", "b"]))).toBe("// a\n// b")
  })
})

describe("serializeTs with a __proto__ key", () => {
  it("emits a computed key that evaluates to an own property", () => {
    const value = JSON.parse('{"__proto__":1,"a":2}')
    const back = vm.runInNewContext(`(${serializeTs(value)})`, {})
    expect(Object.hasOwn(back, "__proto__")).toBeTruthy()
    expect(Object.keys(back)).toStrictEqual(["__proto__", "a"])
    expect(Object.getOwnPropertyDescriptor(back, "__proto__")?.value).toBe(1)
  })
})
