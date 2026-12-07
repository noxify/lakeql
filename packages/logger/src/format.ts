import { inspect } from "node:util"

import { format } from "winston"

import { redact, stripUrl } from "./redact"

const { combine, errors, timestamp: timestampFn, colorize, printf } = format

const SPLAT = Symbol.for("splat")

const networkCodes = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "EADDRINUSE",
  "ECONNREFUSED",
  "EPIPE",
  "ENOTFOUND",
  "ENETUNREACH",
  "EAI_AGAIN",
])

interface DevInfo {
  timestamp?: unknown
  level?: unknown
  message?: unknown
  [key: string]: unknown
}

/**
 * Renders one log entry as a dev console line. It never throws on error values
 * of any shape.
 *
 * @param info - The winston info object.
 * @returns The formatted line.
 */
export const formatDevLine = ({
  timestamp,
  level,
  message,
  ...rest
}: DevInfo) => {
  const { context, metadata, err } = {
    context: {},
    err: {},
    metadata: {},
    ...rest,
  } as { context: object; metadata: object; err: Record<string, unknown> }
  let finalError: unknown = err
  const coloredContext = inspect(redact(context), {
    colors: true,
    compact: true,
    depth: 10,
    showHidden: false,
  })
  const coloredMetadata = inspect(metadata, {
    colors: true,
    compact: true,
    depth: 10,
    showHidden: false,
  })
  if (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    networkCodes.has(err.code as string)
  ) {
    const url = (err.options as { url?: unknown } | undefined)?.url
    finalError = {
      success: false,
      errors: err.message,
      statusCode: err.code,
      source:
        url === undefined || url === null ? undefined : stripUrl(String(url)),
    }
  }
  const coloredError = inspect(redact(finalError), {
    colors: true,
    compact: false,
    depth: 10,
    showHidden: false,
  })
  const hasContext = coloredContext !== "{}"
  const hasMetadata = coloredMetadata !== "{}"
  const hasError = coloredError !== "{}"
  const contextOutput = hasContext ? `\nContext: ${coloredContext}` : ""
  const metadataOutput = hasMetadata ? `\nMetadata: ${coloredMetadata}` : ""
  const errorOutput = hasError ? `\nError: ${coloredError}` : ""
  return `[${timestamp as string}] ${level as string} - ${message as string}${contextOutput}${metadataOutput}${errorOutput}`
}

/**
 * Merges the extra arguments of a log call into the info object and leaves the
 * message text alone, so `%` in a message stays literal.
 */
const mergeMeta = format((info) => {
  const extra = (info as unknown as Record<symbol, unknown>)[SPLAT]
  if (Array.isArray(extra)) {
    for (const item of extra) {
      Object.assign(info, item)
    }
  }
  return info
})

export const devFormat = combine(
  format((info) => {
    info.level = info.level.toUpperCase()
    return info
  })(),
  colorize(),
  timestampFn(),
  mergeMeta(),
  errors({ stack: true }),
  printf((info) => formatDevLine(info))
)
