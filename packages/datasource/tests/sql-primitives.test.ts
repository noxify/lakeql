import { describe, expect, it } from "vitest"

import {
  DataSourceValidationError,
  rejectControlCharsInValue,
} from "../src/index"

function thrown(fn: () => void): unknown {
  try {
    fn()
  } catch (error) {
    return error
  }
  return undefined
}

describe(rejectControlCharsInValue, () => {
  it("accepts a string without control characters", () => {
    expect(() =>
      rejectControlCharsInValue("plain 'text' ü", "Value", "a")
    ).not.toThrow()
  })

  it.each(["a\nb", "a\tb", "a\rb", "a\0b", "a\u007Fb", "a\u009Fb"])(
    "throws a validation error carrying the field for %j",
    (value) => {
      const error = thrown(() =>
        rejectControlCharsInValue(value, "Value for notes", "notes")
      )

      expect(error).toBeInstanceOf(DataSourceValidationError)
      expect((error as DataSourceValidationError).field).toBe("notes")
      expect((error as DataSourceValidationError).message).toContain(
        "Value for notes"
      )
      expect((error as DataSourceValidationError).message).not.toContain(value)
    }
  )

  it("leaves field unset when none is given", () => {
    const error = thrown(() => rejectControlCharsInValue("a\nb", "Value"))

    expect(error).toBeInstanceOf(DataSourceValidationError)
    expect((error as DataSourceValidationError).field).toBeUndefined()
  })
})
