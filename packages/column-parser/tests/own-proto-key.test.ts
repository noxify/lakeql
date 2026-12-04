import { describe, expect, it } from "vitest"

import { parseColumns } from "../src/index"

describe("parseColumns own __proto__ column", () => {
  it("keeps a column named __proto__ as an own key", () => {
    const result = parseColumns([
      { name: "__proto__", type: "varchar", extra: "", description: "" },
      { name: "b", type: "integer", extra: "", description: "" },
    ])
    expect(Object.keys(result)).toStrictEqual(["__proto__", "b"])
    expect(Object.getOwnPropertyDescriptor(result, "__proto__")?.value).toBe(
      "varchar"
    )
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
  })
})
