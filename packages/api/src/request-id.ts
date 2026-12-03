/**
 * One request id per GraphQL request, so an API consumer who reports an error
 * can hand over an id that leads straight to the server log entry.
 *
 * LakeQL always generates the id. It is sent as the `x-request-id` response
 * header, added to every error as `extensions.requestId`, and logged with each
 * error. An `x-request-id` the caller sent is never used as the id: it is not
 * guaranteed to be unique and a caller controls it. When present, it is logged
 * separately as `clientRequestId`, cut to a safe length and character set, so
 * a gateway's own id still finds the request.
 *
 * @module
 */

import type { Plugin } from "graphql-yoga"

/** Header that carries the request id in the response and, optionally, in the request. */
export const REQUEST_ID_HEADER = "x-request-id"

/** Longest client request id kept for the log. Longer values are cut. */
export const CLIENT_REQUEST_ID_MAX_LENGTH = 128

/** Characters a client request id keeps. Everything else is dropped. */
const UNSAFE_CHARACTERS = /[^\w.:@/-]/gu

/** The ids of one request. */
export interface RequestIds {
  /** The id LakeQL generated for this request. */
  requestId: string
  /** The caller's `x-request-id`, sanitized, when it sent a usable one. */
  clientRequestId?: string
}

/**
 * Sanitizes a caller-supplied request id for logging.
 *
 * Keeps letters, digits and `_ . : @ / -`, then cuts the result to
 * {@link CLIENT_REQUEST_ID_MAX_LENGTH} characters, so a header value cannot
 * break a log line or flood it.
 *
 * @param value - The raw header value, or `null` when the header is absent.
 * @returns The sanitized id, or `undefined` when nothing usable is left.
 */
export function sanitizeClientRequestId(
  value: string | null | undefined
): string | undefined {
  if (value === null || value === undefined) {
    return undefined
  }
  const safe = value
    .replaceAll(UNSAFE_CHARACTERS, "")
    .slice(0, CLIENT_REQUEST_ID_MAX_LENGTH)
  return safe === "" ? undefined : safe
}

const idsByRequest = new WeakMap<Request, RequestIds>()

/**
 * Returns the ids LakeQL assigned to a request, once the request-id plugin
 * has seen it.
 *
 * @param request - The incoming request.
 * @returns The request's ids, or `undefined` for a request the plugin did not
 *   handle.
 */
export function requestIdsOf(request: Request): RequestIds | undefined {
  return idsByRequest.get(request)
}

/**
 * Adds `requestId` to the extensions of every error of one execution result.
 *
 * The error objects stay as they are, with a new `extensions` object: Yoga
 * derives the HTTP status and headers from `extensions.http` of real
 * `GraphQLError`s while it serializes the result, so copies would lose them.
 */
function addToResult(result: unknown, requestId: string): void {
  const errors = (result as { errors?: unknown } | null)?.errors
  if (!Array.isArray(errors)) {
    return
  }
  for (const error of errors) {
    if (typeof error === "object" && error !== null) {
      const target = error as { extensions?: Record<string, unknown> }
      target.extensions = { ...target.extensions, requestId }
    }
  }
}

/**
 * Creates the Yoga plugin that assigns and propagates the request id.
 *
 * It replaces Yoga's own request-id handling, so the response header, the
 * error extensions and the log always carry the same id. Streamed results get
 * the header but no `extensions.requestId`.
 *
 * @param options.generateRequestId - Produces a new id. Defaults to a random
 *   UUID.
 * @returns A Yoga plugin.
 */
export function createRequestIdPlugin(
  options: { generateRequestId?: () => string } = {}
): Plugin {
  const generate =
    options.generateRequestId ?? (() => globalThis.crypto.randomUUID())

  return {
    onRequest({ request }) {
      const clientRequestId = sanitizeClientRequestId(
        request.headers.get(REQUEST_ID_HEADER)
      )
      idsByRequest.set(request, {
        requestId: generate(),
        ...(clientRequestId === undefined ? {} : { clientRequestId }),
      })
    },
    onResultProcess({ request, result }) {
      const ids = idsByRequest.get(request)
      if (!ids) {
        return
      }
      // A batch is an array of results; a stream is left alone.
      for (const entry of Array.isArray(result) ? result : [result]) {
        addToResult(entry, ids.requestId)
      }
    },
    onResponse({ request, response }) {
      const ids = idsByRequest.get(request)
      if (ids) {
        response.headers.set(REQUEST_ID_HEADER, ids.requestId)
      }
    },
  }
}
