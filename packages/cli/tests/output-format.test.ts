import { stripVTControlCharacters } from "node:util"

import { describe, expect, it } from "vitest"

import { highlightTsLine, wrapText } from "@/output-format"
import { serializeDeterministic } from "@/pipeline/serialize"

describe(highlightTsLine, () => {
  it.each(['x = "abc', "it's", '"', "x = `abc"])(
    "keeps a lone quote character in %j",
    (line) => {
      expect(stripVTControlCharacters(highlightTsLine(line))).toBe(line)
    }
  )
})

describe(serializeDeterministic, () => {
  it("throws a TypeError for values JSON cannot represent", () => {
    expect(() => serializeDeterministic(undefined)).toThrow(
      new TypeError("value is not JSON-serializable")
    )
  })
})

describe(wrapText, () => {
  it("does not throw for a negative prefix width", () => {
    expect(wrapText("a b", -5)).toStrictEqual(["a b"])
  })
})
