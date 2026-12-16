/**
 * An exact decimal value for the data-source contract, and the helpers every
 * write path uses to check one against a column's precision and scale.
 *
 * @module
 */
import { DataSourceValidationError } from "./errors/validation-error"
/** The most digits any adapter reads or writes (ClickHouse `Decimal256`). */
const MAX_DIGITS = 76
/** The longest raw text `tryParse` looks at, so long input never reaches the regex. */
const MAX_RAW_LENGTH = 200
/** Decimal text: optional minus, integer digits, optional fraction digits. */
const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/u
/** Brand that survives two copies of this package in one dependency tree. */
const BRAND = Symbol.for("lakeql.DecimalValue")
/** Splits canonical text into its parts. */
interface DecimalParts {
  negative: boolean
  integer: string
  fraction: string
}
/**
 * Canonicalizes valid decimal text: leading zeros of the integer part fall
 * away, fraction digits stay as they are, and a zero value has no sign.
 */
function canonicalParts(text: string): DecimalParts {
  const negative = text.startsWith("-")
  const unsigned = negative ? text.slice(1) : text
  const dot = unsigned.indexOf(".")
  const rawInteger = dot === -1 ? unsigned : unsigned.slice(0, dot)
  const fraction = dot === -1 ? "" : unsigned.slice(dot + 1)
  let start = 0
  while (start < rawInteger.length - 1 && rawInteger[start] === "0") {
    start += 1
  }
  const integer = rawInteger.slice(start)
  const isZero = /^0*$/u.test(integer) && /^0*$/u.test(fraction)
  return { negative: negative && !isZero, integer, fraction }
}
/**
 * An exact decimal number, held as validated text.
 *
 * It exists because a decimal is never a JavaScript number, and because an
 * adapter's query compiler does not know the type of the column a value is
 * bound to. `bigint` is told apart with `typeof`; `DecimalValue.is` does the
 * same for decimals.
 *
 * Use {@link DecimalValue.tryParse} or {@link DecimalValue.parse} to create
 * one. The object is frozen.
 */
export class DecimalValue {
  /**
   * Canonical text: `[-]digits[.digits]`, no leading zeros in the integer
   * part, no exponent, no `+`. Fraction digits are kept as given, so `12.50`
   * has scale 2.
   */
  readonly text: string
  /** Number of digits of the smallest type that holds the value (1 to 76). */
  readonly precision: number
  /** Number of fraction digits in {@link text}. */
  readonly scale: number
  /** Brand checked by {@link DecimalValue.is}. */
  readonly [BRAND] = true
  private constructor(parts: DecimalParts) {
    const { negative, integer, fraction } = parts
    this.text = `${negative ? "-" : ""}${integer}${fraction === "" ? "" : `.${fraction}`}`
    this.scale = fraction.length
    this.precision = Math.max(
      1,
      fraction.length + (integer === "0" ? 0 : integer.length)
    )
    Object.freeze(this)
  }
  /**
   * Parses decimal text without throwing.
   *
   * @param text - Text of the form `-?digits(.digits)?`, at most 200
   *   characters. Its canonical form has at most 76 digits.
   * @returns The value, or `undefined` when the text is not a valid decimal.
   */
  static tryParse(text: string): DecimalValue | undefined {
    if (
      typeof text !== "string" ||
      text.length > MAX_RAW_LENGTH ||
      !DECIMAL_TEXT.test(text)
    ) {
      return undefined
    }
    const value = new DecimalValue(canonicalParts(text))
    return value.precision > MAX_DIGITS ? undefined : value
  }
  /**
   * Parses decimal text.
   *
   * @param text - Text of the form `-?digits(.digits)?`.
   * @returns The value.
   * @throws {DataSourceValidationError} When the text is not a valid decimal
   *   of at most 76 digits. The message never contains the text.
   */
  static parse(text: string): DecimalValue {
    const value = DecimalValue.tryParse(text)
    if (value === undefined) {
      throw new DataSourceValidationError(
        `Expected a decimal as text (digits with an optional fraction, at most ${MAX_DIGITS} digits)`
      )
    }
    return value
  }
  /**
   * Tells whether a value is a {@link DecimalValue}. It checks a brand, not
   * `instanceof`, so two copies of this package do not break it.
   *
   * @param value - Any value.
   * @returns `true` for a decimal value.
   */
  static is(value: unknown): value is DecimalValue {
    return (
      typeof value === "object" &&
      value !== null &&
      (value as Record<symbol, unknown>)[BRAND] === true &&
      typeof (value as { text?: unknown }).text === "string"
    )
  }
  /** @returns The canonical text. */
  toString(): string {
    return this.text
  }
  /** @returns The canonical text, so logs and caches do not see an empty object. */
  toJSON(): string {
    return this.text
  }
}
/** The outcome of {@link fitDecimal}. */
export type FitDecimalResult =
  | {
      ok: true
      /** The text padded to the scale. */
      text: string
      /** The digits without the point, with the sign. */
      unscaled: bigint
    }
  | { ok: false; reason: "invalid" | "scale" | "precision" }
/**
 * Checks a value against a column's precision and scale, and returns it
 * padded to the scale. Nothing is rounded. Every write path counts digits
 * here, so there is one place that does.
 *
 * - `invalid`: not valid decimal text.
 * - `scale`: more fraction digits than `scale`.
 * - `precision`: more integer digits than `precision - scale`.
 *
 * @param value - A decimal value, decimal text, or a `bigint` (an integer).
 * @param precision - The number of digits of the column.
 * @param scale - The number of fraction digits of the column.
 * @returns The padded text and the unscaled `bigint`, or the reason it does
 *   not fit.
 */
export function fitDecimal(
  value: DecimalValue | string | bigint,
  precision: number,
  scale: number
): FitDecimalResult {
  let decimal: DecimalValue | undefined
  if (DecimalValue.is(value)) {
    decimal = value
  } else if (typeof value === "bigint") {
    decimal = DecimalValue.tryParse(value.toString())
  } else if (typeof value === "string") {
    decimal = DecimalValue.tryParse(value)
  }
  if (decimal === undefined) {
    return { ok: false, reason: "invalid" }
  }
  const { negative, integer, fraction } = canonicalParts(decimal.text)
  if (fraction.length > scale) {
    return { ok: false, reason: "scale" }
  }
  const integerDigits = integer === "0" ? 0 : integer.length
  if (integerDigits > precision - scale) {
    return { ok: false, reason: "precision" }
  }
  const padded = fraction.padEnd(scale, "0")
  const sign = negative ? "-" : ""
  return {
    ok: true,
    text: `${sign}${integer}${scale === 0 ? "" : `.${padded}`}`,
    unscaled: BigInt(`${sign}${integer}${padded}`),
  }
}
const DIGITS = /^\d+$/u
/**
 * Reads precision and scale from an engine type text such as `decimal(10, 2)`
 * or `Decimal(10)` (scale 0). Spaces are allowed anywhere.
 *
 * @param engineType - The engine type text.
 * @returns The parameters, or `undefined` when the text has no parentheses,
 *   or when `1 <= precision <= 76` or `0 <= scale <= precision` does not hold.
 */
export function parseDecimalParameters(
  engineType: string
): { precision: number; scale: number } | undefined {
  const open = engineType.indexOf("(")
  const close = engineType.lastIndexOf(")")
  if (open === -1 || close <= open) {
    return undefined
  }
  const parts = engineType
    .slice(open + 1, close)
    .split(",")
    .map((part) => part.trim())
  if (parts.length > 2 || !parts.every((part) => DIGITS.test(part))) {
    return undefined
  }
  const precision = Number(parts[0])
  const scale = parts.length === 2 ? Number(parts[1]) : 0
  if (
    precision < 1 ||
    precision > MAX_DIGITS ||
    scale < 0 ||
    scale > precision
  ) {
    return undefined
  }
  return { precision, scale }
}
