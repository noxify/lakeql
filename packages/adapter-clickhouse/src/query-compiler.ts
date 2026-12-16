import { PostgresQueryCompiler } from "kysely"

/**
 * Derives the ClickHouse parameter type for a bound value.
 *
 * Every JS `Date` is bound as `DateTime64(3, 'UTC')`, whatever the column
 * type, so one rule covers `Date`, `Date32`, `DateTime` and `DateTime64`.
 *
 * @param value - The value Kysely hands to the compiler.
 * @returns The ClickHouse type name for the `{pN:Type}` placeholder.
 * @throws {TypeError} For invalid dates, `null`, `undefined` and any type
 *   that has no mapping. The message never contains the value.
 */
function clickHouseParameterType(value: unknown): string {
  switch (typeof value) {
    case "string": {
      return "String"
    }
    case "number": {
      if (Number.isSafeInteger(value)) {
        return "Int64"
      }
      if (Number.isFinite(value)) {
        return "Float64"
      }
      throw new TypeError("Unsupported ClickHouse query parameter: number")
    }
    case "boolean": {
      return "Bool"
    }
    case "bigint": {
      return "Int128"
    }
    default: {
      if (value instanceof Date) {
        if (Number.isNaN(value.getTime())) {
          throw new TypeError(
            "Unsupported ClickHouse query parameter: invalid Date"
          )
        }
        return "DateTime64(3, 'UTC')"
      }
      throw new TypeError(
        `Unsupported ClickHouse query parameter: ${value === null ? "null" : typeof value}`
      )
    }
  }
}

/**
 * Postgres query compiler that emits ClickHouse typed named placeholders
 * (`{p1:String}`) instead of Postgres `$n`. The values travel as query
 * parameters, so they never appear in the SQL text.
 */
export class ClickHouseQueryCompiler extends PostgresQueryCompiler {
  protected override appendValue(parameter: unknown): void {
    const type = clickHouseParameterType(parameter)
    this.addParameter(parameter)
    this.append(`{p${this.numParameters}:${type}}`)
  }

  // ClickHouse evaluates backslash escapes inside quoted identifiers.
  // Overrides an instance hook of Kysely's compiler, so it cannot be static.
  // eslint-disable-next-line class-methods-use-this
  protected override sanitizeIdentifier(identifier: string): string {
    return identifier.replaceAll("\\", "\\\\").replaceAll('"', '""')
  }
}
