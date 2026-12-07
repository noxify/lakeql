import { DataSourceValidationError } from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import type { JsonSchema } from "../src/converter"
import { transformRecord } from "../src/row-transform"

const schema: JsonSchema = {
  type: "object",
  properties: {
    name: { type: ["string", "null"] },
    tags: { type: ["array", "null"], items: { type: "string" } },
  },
}
describe("lone surrogates in string columns", () => {
  it.each(["a\uD800b", "\uDC00", "tail\uD83D"])(
    "rejects %j with a 400 that names the column",
    (value) => {
      expect(() => transformRecord({ name: value }, schema)).toThrow(
        DataSourceValidationError
      )
      expect(() => transformRecord({ name: value }, schema)).toThrow(/"name"/u)
    }
  )

  it("rejects a lone surrogate inside an array element", () => {
    expect(() => transformRecord({ tags: ["ok", "\uD800"] }, schema)).toThrow(
      /"tags"/u
    )
  })

  it("keeps valid pairs, NUL and the empty string", () => {
    for (const name of ["a\u{1F600}b", "a\u0000b", ""]) {
      expect(transformRecord({ name }, schema)["name"]).toBe(name)
    }
  })
})
