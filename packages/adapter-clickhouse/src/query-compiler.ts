import { DataSourceValidationError, DecimalValue } from "@lakeql/datasource"
import { PostgresQueryCompiler } from "kysely"
/** Bounds of the ClickHouse integer types a `bigint` parameter can be bound as. */
const INT128_MIN = -(2n ** 127n)
const INT128_MAX = 2n ** 127n - 1n
const INT256_MIN = -(2n ** 255n)
const INT256_MAX = 2n ** 255n - 1n
const UINT256_MAX = 2n ** 256n - 1n
/**
 * Picks the narrowest of `Int128`, `Int256` and `UInt256` that holds a
 * `bigint`. ClickHouse compares the parameter with the column across integer
 * types, so the parameter type only has to hold the value exactly.
 *
 * @throws {DataSourceValidationError} When the value is outside every type.
 *   The message never contains the value.
 */
function bigintParameterType(value: bigint): string {
  if (value >= INT128_MIN && value <= INT128_MAX) {
    return "Int128"
  }
  if (value >= INT256_MIN && value <= INT256_MAX) {
    return "Int256"
  }
  if (value >= 0n && value <= UINT256_MAX) {
    return "UInt256"
  }
  throw new DataSourceValidationError(
    "A filter value is outside the range of every ClickHouse integer type (-2^255 to 2^256-1)"
  )
}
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
 * @throws {DataSourceValidationError} For a `bigint` outside -2^255 to 2^256-1.
 */
function clickHouseParameterType(value: unknown): string {
  // The precision and scale come from the text of the value, so ClickHouse
  // never cuts off a fraction digit (it does when the type has fewer). A
  // `DecimalValue` has at most 76 digits, the limit of `Decimal256`.
  if (DecimalValue.is(value)) {
    return `Decimal(${value.precision}, ${value.scale})`
  }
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
      return bigintParameterType(value)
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
