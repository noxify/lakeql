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
describe("serializeTs with data shaped like an expression or comment", () => {
  it("prints plain data with an `__type: expr` key as an object", () => {
    expect(serializeTs({ __type: "expr", code: "evil()" })).toBe(
      ["{", '  __type: "expr",', '  code: "evil()",', "}"].join("\n")
    )
  })

  it("prints plain data with an `__type: comment` key as an object", () => {
    expect(serializeTs({ __type: "comment", lines: ["x"] })).toBe(
      ["{", '  __type: "comment",', "  lines: [", '    "x",', "  ],", "}"].join(
        "\n"
      )
    )
  })

  it("still prints values made by expr() as code", () => {
    expect(serializeTs({ a: expr("env.A") })).toBe(
      ["{", "  a: env.A,", "}"].join("\n")
    )
  })

  it("prefixes every part of a multi-line comment line with //", () => {
    const out = serializeTs({
      a: 1,
      z: comment(["first\nsecond", "third\r\nfourth"]),
    })
    expect(out).toBe(
      [
        "{",
        "  a: 1,",
        "  // first",
        "  // second",
        "  // third",
        "  // fourth",
        "}",
      ].join("\n")
    )
    expect(() => new vm.Script(`(${out})`)).not.toThrow()
  })
})
