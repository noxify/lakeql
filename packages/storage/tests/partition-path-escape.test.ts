import { DataSourceValidationError } from "@lakeql/datasource"
import * as fc from "fast-check"
import { describe, expect, it } from "vitest"

import {
  escapePartitionValue,
  generateCustomPartitionPath,
  groupRecordsByCustomPartition,
} from "../src/write-pipeline"
import { partitionSegments } from "./support/segments"

/** The Hive rule read the other way round: `%XX` becomes the character. */
function unescape(value: string): string {
  return value.replaceAll(/%(?<hex>[0-9A-F]{2})/gu, (_match, hex: string) =>
    String.fromCodePoint(Number.parseInt(hex, 16))
  )
}

const segments = partitionSegments("region")

/** The directory part of a generated path, without the file name. */
function directory(record: Record<string, unknown>): string {
  const path = generateCustomPartitionPath(record, segments)
  return path.slice(0, path.lastIndexOf("/"))
}

const valueArb = fc
  .oneof(fc.string({ unit: "binary" }), fc.string())
  .filter((value) => value !== "")

describe("partition value escaping", () => {
  it.each([
    ["EU", "EU"],
    ["a/b", "a%2Fb"],
    ["../x", "..%2Fx"],
    ["a=b", "a%3Db"],
    ["100%", "100%25"],
    ["line\nbreak", "line%0Abreak"],
    ["tab\there", "tab%09here"],
    ["München", "München"],
    ["a b", "a b"],
    ["a:b?c*d", "a%3Ab%3Fc%2Ad"],
  ])("escapes %j as %j", (value, escaped) => {
    expect(escapePartitionValue(value)).toBe(escaped)
  })

  it("keeps a value with a slash in one directory level", () => {
    const path = generateCustomPartitionPath({ region: "EU/../west" }, segments)
    expect(path.split("/")).toHaveLength(2)
    expect(path.startsWith("region=EU%2F..%2Fwest/")).toBeTruthy()
  })

  it("escapes the value in grouped paths too", () => {
    const grouped = groupRecordsByCustomPartition(
      [{ region: "a/b" }, { region: "a/b" }, { region: "a%2Fb" }],
      segments
    )
    const paths = [...grouped.keys()].map((path) =>
      path.slice(0, path.lastIndexOf("/"))
    )
    expect(paths.toSorted()).toStrictEqual(["region=a%252Fb", "region=a%2Fb"])
  })

  it("writes a value of any shape as one directory level named column=value", () => {
    fc.assert(
      fc.property(valueArb, (value) => {
        const dir = directory({ region: value })
        expect(dir.startsWith("region=")).toBeTruthy()
        expect(dir.split("/")).toHaveLength(1)
        expect(unescape(dir.slice("region=".length))).toBe(value)
      }),
      { numRuns: 500 }
    )
  })

  it("never leaves a reserved character in the escaped value", () => {
    fc.assert(
      fc.property(valueArb, (value) => {
        expect(escapePartitionValue(value)).not.toMatch(
          // oxlint-disable-next-line no-control-regex
          /[\u0000-\u001F\u007F"#'*/:=?\\{[\]^]/u
        )
      }),
      { numRuns: 500 }
    )
  })

  it("gives different values different directories", () => {
    fc.assert(
      fc.property(valueArb, valueArb, (first, second) => {
        fc.pre(first !== second)
        expect(directory({ region: first })).not.toBe(
          directory({ region: second })
        )
      }),
      { numRuns: 500 }
    )
  })
})
describe("partition values that are not valid text or not primitive", () => {
  it.each(["a\uD800b", "\uDC00"])(
    "rejects the lone surrogate %j with a 400 that names the field",
    (value) => {
      const error = (() => {
        try {
          generateCustomPartitionPath({ region: value }, segments)
        } catch (error_) {
          return error_
        }
      })()
      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("region")
      expect(() =>
        groupRecordsByCustomPartition([{ region: value }], segments)
      ).toThrow(DataSourceValidationError)
    }
  )

  it.each([[[]], [["a"]], [{}], [{ a: 1 }], [new Date(0)], [Symbol("x")]])(
    "rejects %j for a non-date segment",
    (value) => {
      expect(() =>
        generateCustomPartitionPath({ region: value }, segments)
      ).toThrow(DataSourceValidationError)
      expect(() =>
        groupRecordsByCustomPartition([{ region: value }], segments)
      ).toThrow(DataSourceValidationError)
    }
  )

  it.each([
    ["EU", "region=EU"],
    [7, "region=7"],
    [true, "region=true"],
    [10n, "region=10"],
  ])("accepts %s", (value, expected) => {
    expect(directory({ region: value })).toBe(expected)
  })
})
