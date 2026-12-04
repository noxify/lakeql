import { describe, expect, it } from "vitest"

import { zipRow } from "../src/adapter"

describe("zipRow own __proto__ column", () => {
  it("keeps a column named __proto__ as an own key", () => {
    const record = zipRow(
      [{ evil: 1 }, 2],
      [
        { name: "__proto__", type: "varchar" },
        { name: "b", type: "integer" },
      ]
    )
    expect(Object.keys(record)).toStrictEqual(["__proto__", "b"])
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
    expect(Object.hasOwn(record, "evil")).toBeFalsy()
  })
})
