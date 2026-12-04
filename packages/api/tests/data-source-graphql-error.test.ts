import type {
  DataSourceError,
  DataSourceErrorCategory,
} from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { DataSourceGraphQLError } from "../src/data-source-graphql-error"

function failure(category: string): DataSourceError {
  return { category } as DataSourceError & {
    category: DataSourceErrorCategory
  }
}

describe(DataSourceGraphQLError, () => {
  it("maps a known category to its fixed message", () => {
    const error = new DataSourceGraphQLError(failure("auth"))
    expect(error.message).toBe("Permission denied")
    expect(error.extensions["code"]).toBe("PERMISSION_DENIED")
  })

  it.each(["bogus", "constructor", "__proto__", "toString", "hasOwnProperty"])(
    "falls back to the unknown error for category %s",
    (category) => {
      const error = new DataSourceGraphQLError(failure(category))
      expect(error.message).toBe("Unexpected error")
      expect(error.extensions["code"]).toBe("UNKNOWN")
    }
  )
})
