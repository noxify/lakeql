import { describe, expect, it } from "vitest"

import { findBasePathIssue } from "../../src/validation/base-path"

describe(findBasePathIssue, () => {
  it.each([
    "../../etc",
    "a/../b",
    "..",
    ".",
    "a/./b",
    "a/..",
    "/abs",
    "/",
    "a\\b",
    "C:\\x",
    "a\u0000b",
    "x\n",
    "a\u007Fb",
    "a/%2e%2e/b",
    "a/%2E/b",
    "a/x%2Ey/b",
  ])("rejects %j", (basePath) => {
    expect(findBasePathIssue(basePath)).toStrictEqual(expect.any(String))
  })

  it.each([
    "s3://bucket/x",
    "warehouse/data",
    "order_line_items",
    "a//b",
    "a/b/",
    "a/all.parquet/",
    "a/.hidden/b",
    "a/..b/c",
    "a b",
    "a%20b",
  ])("accepts %j", (basePath) => {
    expect(findBasePathIssue(basePath)).toBeUndefined()
  })
})
