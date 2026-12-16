/**
 * The integer scalars `BigInt` and `UnsignedInt`.
 *
 * `BigInt` carries integers of any width as text, so a JSON client never
 * rounds them. `UnsignedInt` is a JSON number from 0 to 2^53-1. Both parse
 * their input strictly: nothing is read with `parseInt`, a fraction or a
 * trailing character is an error, and no value is rounded.
 *
 * @module
 */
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
