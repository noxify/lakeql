import type { ValidationIssue } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it } from "vitest"

import { remapIssuePaths } from "@/pipeline/remap-issue-paths"

function issue(path: (string | number)[]): ValidationIssue {
  return { kind: "schema", path, message: "message" }
}

const value = {
  fields: [
    { name: "order_id", type: "String" },
    {
      name: "address",
      type: "Object",
      fields: [
        { name: "street", type: "String" },
        { name: "street", type: "String" },
        { name: "bad-name", type: "String" },
      ],
    },
    {
      name: "lines",
      type: "Array",
      items: { type: "Object", fields: [{ name: "sku", type: "String" }] },
    },
  ],
}

function remapped(path: (string | number)[]): (string | number)[] | undefined {
  return remapIssuePaths([issue(path)], value)[0]?.path
}

describe(remapIssuePaths, () => {
  it("replaces the index of a root field with its name", () => {
    expect(remapped(["fields", 0, "options", "autoFill"])).toStrictEqual([
      "fields",
      "order_id",
      "options",
      "autoFill",
    ])
  })

  it("keeps a trailing name segment", () => {
    expect(remapped(["fields", 0, "name"])).toStrictEqual([
      "fields",
      "order_id",
      "name",
    ])
  })

  it("follows nested fields and array item fields", () => {
    expect(remapped(["fields", 1, "options"])).toStrictEqual([
      "fields",
      "address",
      "options",
    ])
    expect(remapped(["fields", 1, "fields", 2, "type"])).toStrictEqual([
      "fields",
      "address",
      "fields",
      2,
      "type",
    ])
    expect(
      remapped(["fields", 2, "items", "fields", 0, "options"])
    ).toStrictEqual(["fields", "lines", "items", "fields", "sku", "options"])
  })

  it("keeps the index of a duplicated or invalid name", () => {
    expect(remapped(["fields", 1, "fields", 0, "name"])).toStrictEqual([
      "fields",
      "address",
      "fields",
      0,
      "name",
    ])
    expect(remapped(["fields", 1, "fields", 2, "name"])).toStrictEqual([
      "fields",
      "address",
      "fields",
      2,
      "name",
    ])
  })

  it("leaves other paths and unknown indexes unchanged", () => {
    expect(remapped(["tableName"])).toStrictEqual(["tableName"])
    expect(remapped(["mutation", "partitioning"])).toStrictEqual([
      "mutation",
      "partitioning",
    ])
    expect(remapped(["fields", 9, "name"])).toStrictEqual(["fields", 9, "name"])
  })

  it("returns the issues unchanged when the value has no fields array", () => {
    const issues = [issue(["fields", 0, "name"])]

    expect(remapIssuePaths(issues, { fields: {} })).toBe(issues)
    expect(remapIssuePaths(issues, undefined)).toBe(issues)
  })
})
