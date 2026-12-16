import { ClickHouseError } from "@clickhouse/client"
import {
  AuthenticationError,
  CancellationError,
  DataSourceError,
  NetworkError,
  QueryExecutionError,
  TimeoutError,
} from "@lakeql/datasource"
import { describe, expect, it } from "vitest"

import { classifyClickHouseError } from "../src/errors"
import { ClickHouseValueError } from "../src/row-values"

const MARKER = "marker-value-7731"
const SOURCE = "warehouse"

function serverError(code: string, type: string | undefined, message = MARKER) {
  return new ClickHouseError({ code, message, type })
}

function nodeError(code: string, message = MARKER) {
  return Object.assign(new Error(message), { code })
}

function classify(error: unknown) {
  return classifyClickHouseError(error, SOURCE)
}

describe(classifyClickHouseError, () => {
  it("returns an already classified error by reference", () => {
    const original = new QueryExecutionError("x", "clickhouse", SOURCE)
    expect(classify(original)).toBe(original)
    const validation = new TimeoutError("t", "clickhouse", SOURCE)
    expect(classify(validation)).toBe(validation)
    expect(original).toBeInstanceOf(DataSourceError)
  })

  it("maps the tagged value error to a query error with its own message", () => {
    const error = new ClickHouseValueError(
      'ClickHouse returned an integer outside the safe range for field "v"'
    )
    const result = classify(error)
    expect(result).toBeInstanceOf(QueryExecutionError)
    expect(result.message).toBe(error.message)
    expect(result.cause).toBe(error)
  })

  it.each([
    ["516", "AUTHENTICATION_FAILED"],
    ["192", "UNKNOWN_USER"],
    ["193", "WRONG_PASSWORD"],
  ])("maps code %s to an authentication error", (code, type) => {
    const result = classify(serverError(code, type))
    expect(result).toBeInstanceOf(AuthenticationError)
    expect(result.message).toBe("ClickHouse authentication failed")
  })

  it("maps 497 to an access denied error and appends the server text", () => {
    const text = "analyst: Not enough privileges. grant SELECT ON analytics.t"
    const result = classify(serverError("497", "ACCESS_DENIED", text))
    expect(result).toBeInstanceOf(AuthenticationError)
    expect(result.message).toBe(`ClickHouse access denied: ${text}`)
  })

  it("maps 497 without server text to the plain message", () => {
    expect(classify(serverError("497", "ACCESS_DENIED", "")).message).toBe(
      "ClickHouse access denied"
    )
  })

  it("maps 159 to a timeout error", () => {
    const result = classify(serverError("159", "TIMEOUT_EXCEEDED"))
    expect(result).toBeInstanceOf(TimeoutError)
    expect(result.message).toBe("ClickHouse query timed out")
  })

  it("maps 394 to a cancellation error", () => {
    expect(classify(serverError("394", "QUERY_WAS_CANCELLED"))).toBeInstanceOf(
      CancellationError
    )
  })

  it.each([
    ["241", "MEMORY_LIMIT_EXCEEDED"],
    ["60", "UNKNOWN_TABLE"],
    ["62", "SYNTAX_ERROR"],
  ])("maps code %s to a query error with type and code", (code, type) => {
    const result = classify(serverError(code, type))
    expect(result).toBeInstanceOf(QueryExecutionError)
    expect(result.message).toBe(
      `ClickHouse query failed: ${type} (code ${code})`
    )
  })

  it("names an unknown type when the server sends none", () => {
    expect(classify(serverError("53", undefined)).message).toBe(
      "ClickHouse query failed: UNKNOWN (code 53)"
    )
  })

  it.each([
    "ECONNREFUSED",
    "ENOTFOUND",
    "ECONNRESET",
    "EPIPE",
    "ETIMEDOUT",
    "CERT_HAS_EXPIRED",
    "DEPTH_ZERO_SELF_SIGNED_CERT",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    "SELF_SIGNED_CERT_IN_CHAIN",
    "ERR_TLS_CERT_ALTNAME_INVALID",
  ])("maps node code %s to a network error", (code) => {
    const result = classify(nodeError(code))
    expect(result).toBeInstanceOf(NetworkError)
    expect(result.message).toBe(`ClickHouse network error: ${code}`)
  })

  it("maps the client timeout to a timeout error", () => {
    const result = classify(new Error("Timeout error."))
    expect(result).toBeInstanceOf(TimeoutError)
    expect(result.message).toBe("ClickHouse request timed out")
  })

  it("does not treat a coded error with the timeout text as a client timeout", () => {
    expect(classify(nodeError("EOTHER", "Timeout error."))).toBeInstanceOf(
      QueryExecutionError
    )
  })

  it("maps an AbortError and the abort message to a cancellation error", () => {
    const abort = new Error("x")
    abort.name = "AbortError"
    expect(classify(abort)).toBeInstanceOf(CancellationError)
    expect(classify(new Error("The user aborted a request."))).toBeInstanceOf(
      CancellationError
    )
    expect(classify(new DOMException("aborted", "AbortError"))).toBeInstanceOf(
      CancellationError
    )
  })

  it("maps a DOMException TimeoutError to a timeout error", () => {
    expect(classify(new DOMException("slow", "TimeoutError"))).toBeInstanceOf(
      TimeoutError
    )
  })

  it.each([
    new Error("HTML Form Exception: something"),
    new Error("Field value too long"),
    new TypeError("boom"),
    "text",
    null,
    undefined,
    42,
  ])("maps %s to a generic query error with the cause", (thrown) => {
    const result = classify(thrown)
    expect(result).toBeInstanceOf(QueryExecutionError)
    expect(result.message).toBe("ClickHouse query failed")
    expect(result.cause).toBe(thrown)
  })

  it("sets adapter and data source on every result", () => {
    const result = classify(serverError("62", "SYNTAX_ERROR"))
    expect(result.adapter).toBe("clickhouse")
    expect(result.dataSource).toBe(SOURCE)
  })

  it("never puts the marker value into a message, except the access denied text", () => {
    const errors: unknown[] = [
      serverError("516", "AUTHENTICATION_FAILED"),
      serverError("159", "TIMEOUT_EXCEEDED"),
      serverError("394", "QUERY_WAS_CANCELLED"),
      serverError("241", "MEMORY_LIMIT_EXCEEDED"),
      serverError("62", "SYNTAX_ERROR"),
      serverError("53", undefined),
      nodeError("ECONNREFUSED"),
      nodeError("CERT_HAS_EXPIRED"),
      new Error(MARKER),
      new DOMException(MARKER, "AbortError"),
      new DOMException(MARKER, "TimeoutError"),
      new Error(`${MARKER} The user aborted a request.`),
      MARKER,
    ]
    for (const error of errors) {
      expect(classify(error).message).not.toContain(MARKER)
    }
  })
})
