/**
 * The integer scalars `BigInt` and `UnsignedInt`, and the exact `Decimal`
 * scalar.
 *
 * `BigInt` carries integers of any width as text, so a JSON client never
 * rounds them. `UnsignedInt` is a JSON number from 0 to 2^53-1. `Decimal`
 * carries a fixed-point number as text with the scale of its column. All
 * parse their input strictly: nothing is read with `parseInt`, a fraction or a
 * trailing character is an error, and no value is rounded.
 *
 * @module
 */
import { DecimalValue } from "@lakeql/datasource"
import { GraphQLError, GraphQLScalarType, Kind } from "graphql"
import type { ValueNode } from "graphql"
/** An optional minus and decimal digits only. */
const INTEGER_TEXT = /^-?\d+$/u
/**
 * Parses integer text exactly.
 *
 * @param text - The text to parse.
 * @returns The value as a `bigint`.
 * @throws {GraphQLError} When the text is not an optional minus and digits.
 */
function parseIntegerText(text: string): bigint {
  if (!INTEGER_TEXT.test(text)) {
    throw new GraphQLError(
      `BigInt cannot represent ${JSON.stringify(text)}: send an integer as digits with an optional minus sign.`
    )
  }
  return BigInt(text)
}
/**
 * Reads a variable value for `BigInt`: a string of digits, or a number that is
 * a safe integer. A larger number has already been rounded by the client, so
 * it is rejected with a hint to send a string.
 */
function parseBigIntValue(value: unknown): bigint {
  if (typeof value === "string") {
    return parseIntegerText(value)
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new GraphQLError(
        `BigInt cannot represent the number ${String(value)} exactly: send the value as a string.`
      )
    }
    return BigInt(value)
  }
  throw new GraphQLError(
    "BigInt cannot represent a value that is not a string or an integer number."
  )
}
/**
 * Reads a literal for `BigInt`: an `IntValue` (its exact source text) or a
 * `StringValue` of digits.
 */
function parseBigIntLiteral(ast: ValueNode): bigint {
  if (ast.kind === Kind.INT || ast.kind === Kind.STRING) {
    return parseIntegerText(ast.value)
  }
  throw new GraphQLError(
    "BigInt cannot represent a value that is not an integer or a string of digits.",
    { nodes: ast }
  )
}
/**
 * Formats a resolver value as the text `BigInt` sends. The response
 * transformer already hands over a string; this accepts the other exact forms
 * as a last safeguard.
 */
function serializeBigInt(value: unknown): string {
  if (typeof value === "bigint") {
    return value.toString()
  }
  if (typeof value === "string" && INTEGER_TEXT.test(value)) {
    return value
  }
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value)
  }
  throw new GraphQLError(
    `BigInt cannot represent the value ${String(value)} exactly.`
  )
}
/** Whether a number is an integer in 0 to 2^53-1. */
function isUnsignedSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
}
/**
 * Reads a variable value for `UnsignedInt`: only a number that is a safe
 * integer and not negative.
 */
function parseUnsignedIntValue(value: unknown): number {
  if (!isUnsignedSafeInteger(value)) {
    throw new GraphQLError(
      `UnsignedInt cannot represent ${JSON.stringify(value) ?? String(value)}: send an integer number from 0 to ${Number.MAX_SAFE_INTEGER}.`
    )
  }
  return value
}
/** Reads a literal for `UnsignedInt`: only an `IntValue` in range. */
function parseUnsignedIntLiteral(ast: ValueNode): number {
  if (ast.kind !== Kind.INT) {
    throw new GraphQLError(
      "UnsignedInt cannot represent a non-integer value.",
      {
        nodes: ast,
      }
    )
  }
  const value = Number(ast.value)
  if (!isUnsignedSafeInteger(value)) {
    throw new GraphQLError(
      `UnsignedInt cannot represent ${ast.value}: send an integer from 0 to ${Number.MAX_SAFE_INTEGER}.`,
      { nodes: ast }
    )
  }
  return value
}
/** The `BigInt` scalar: output as a string, input always a JS `bigint`. */
export const BigIntScalar = new GraphQLScalarType<bigint, string>({
  name: "BigInt",
  description:
    "An integer of any width. It is sent as a string of digits, so no client rounds it. Input is an integer literal, a string of digits, or a number up to 2^53-1.",
  serialize: serializeBigInt,
  parseValue: parseBigIntValue,
  parseLiteral: parseBigIntLiteral,
})
/** The `UnsignedInt` scalar: a JSON number from 0 to 2^53-1. */
export const UnsignedIntScalar = new GraphQLScalarType<number, number>({
  name: "UnsignedInt",
  description:
    "A non-negative integer from 0 to 9007199254740991 (2^53-1), sent as a JSON number.",
  serialize: parseUnsignedIntValue,
  parseValue: parseUnsignedIntValue,
  parseLiteral: parseUnsignedIntLiteral,
})
/** Decimal text: an optional minus, digits, and an optional fraction. */
const DECIMAL_TEXT = /^-?\d+(?:\.\d+)?$/u
/** The most significant digits a variable number may have (a double keeps about 15). */
const MAX_NUMBER_DIGITS = 15
/**
 * Parses decimal text exactly. The message never contains the text.
 *
 * @param text - The text to parse.
 * @param nodes - The literal node, when the text comes from a literal.
 * @returns The value.
 * @throws {GraphQLError} When the text is not decimal text of at most 76 digits.
 */
function parseDecimalText(text: string, nodes?: ValueNode): DecimalValue {
  const value = DecimalValue.tryParse(text)
  if (value === undefined) {
    throw new GraphQLError(
      "Decimal cannot represent this value: send digits with an optional minus sign and an optional fraction, without an exponent, at most 76 digits.",
      nodes === undefined ? undefined : { nodes }
    )
  }
  return value
}
/** Counts the significant digits of a plain number text (no leading zeros). */
function significantDigits(text: string): number {
  return text.replaceAll(/[-.]/gu, "").replace(/^0+/u, "").length
}
/**
 * Reads a variable value for `Decimal`: a string, or a number without
 * exponent and with at most 15 significant digits. A longer number has
 * already been rounded by the client, so it is rejected with a hint to send a
 * string.
 */
function parseDecimalValue(value: unknown): DecimalValue {
  if (typeof value === "string") {
    return parseDecimalText(value)
  }
  if (typeof value === "number") {
    const text = String(value)
    if (
      !Number.isFinite(value) ||
      text.includes("e") ||
      significantDigits(text) > MAX_NUMBER_DIGITS
    ) {
      throw new GraphQLError(
        "Decimal cannot represent this number exactly: send the value as a string."
      )
    }
    return parseDecimalText(text)
  }
  throw new GraphQLError(
    "Decimal cannot represent a value that is not a string or a number."
  )
}
/**
 * Reads a literal for `Decimal`: an `IntValue`, a `FloatValue` without
 * exponent, or a `StringValue`, each by its exact source text.
 */
function parseDecimalLiteral(ast: ValueNode): DecimalValue {
  if (ast.kind === Kind.FLOAT && /e/iu.test(ast.value)) {
    throw new GraphQLError(
      "Decimal cannot represent a number with an exponent: send the value as a string without an exponent.",
      { nodes: ast }
    )
  }
  if (
    ast.kind === Kind.INT ||
    ast.kind === Kind.FLOAT ||
    ast.kind === Kind.STRING
  ) {
    return parseDecimalText(ast.value, ast)
  }
  throw new GraphQLError(
    "Decimal cannot represent a value that is not a number or a string.",
    { nodes: ast }
  )
}
/**
 * Formats a resolver value as the text `Decimal` sends. The response
 * transformer has already checked and padded the text; this only accepts that
 * form. A number or `bigint` is an error, never a guess.
 */
function serializeDecimal(value: unknown): string {
  if (typeof value === "string" && DECIMAL_TEXT.test(value)) {
    return value
  }
  throw new GraphQLError(
    "Decimal cannot represent a resolver value that is not decimal text."
  )
}
/** The `Decimal` scalar: output as text with the scale of the column, input a `DecimalValue`. */
export const DecimalScalar = new GraphQLScalarType<DecimalValue, string>({
  name: "Decimal",
  description:
    "An exact decimal number. It is sent as a string with the scale of the column, so no client rounds it. Input is a string, an integer or float literal, or a number without exponent and with at most 15 significant digits.",
  serialize: serializeDecimal,
  parseValue: parseDecimalValue,
  parseLiteral: parseDecimalLiteral,
})
