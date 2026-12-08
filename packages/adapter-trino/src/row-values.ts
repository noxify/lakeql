/**
 * Normalization of nested `ROW` values delivered by the Trino protocol.
 *
 * Trino sends a `ROW` value as a positional array; the field names exist only
 * in the column's `typeSignature`. The adapter contract is that nested values
 * reach the read strategy as objects keyed by field name, so the row zipper
 * zips each positional value with the names from the signature, also inside
 * arrays and nested rows. Names are delivered as stored (Hive keeps them in
 * lower case); the response transformer matches them case-insensitively.
 *
 * @module
 */
import type { ClientTypeSignature } from "@lakeql/trino-client"

/**
 * Converts a positional `ROW` value to an object keyed by the signature's
 * field names, recursing into each field's own signature.
 *
 * @throws {Error} When the value count differs from the field count.
 */
function zipRowFields(
  values: unknown[],
  signature: ClientTypeSignature,
  path: string
): Record<string, unknown> | unknown[] {
  const names: string[] = []
  const signatures: ClientTypeSignature[] = []
  for (const parameter of signature.arguments) {
    if (parameter.kind !== "NAMED_TYPE") {
      return values
    }
    const name = parameter.value.fieldName?.name
    if (name === undefined) {
      // An anonymous field has no key to use; keep the positional array.
      return values
    }
    names.push(name)
    signatures.push(parameter.value.typeSignature)
  }
  if (values.length !== names.length) {
    throw new Error(
      `Row value count (${values.length}) does not match field count (${names.length})`
    )
  }
  return Object.fromEntries(
    names.map((name, index) => [
      name,
      normalizeNested(
        values[index],
        signatures[index],
        path === "" ? name : `${path}.${name}`
      ),
    ])
  )
}

/** Trino's text form of a `timestamp(p)` value. */
const TRINO_TIMESTAMP =
  /^(?<date>\d{4}-\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2})(?:\.(?<fraction>\d+))?$/u

/**
 * Converts Trino's `timestamp(p)` text (`2026-11-26 09:00:00.123456`) into an
 * ISO 8601 UTC string with millisecond precision (`2026-11-26T09:00:00.123Z`),
 * the same instant and precision a top-level `DateTime` field reads as. A
 * value in any other form is kept unchanged.
 */
function toIsoTimestamp(value: unknown): unknown {
  if (typeof value !== "string") {
    return value
  }
  const groups = TRINO_TIMESTAMP.exec(value)?.groups
  if (groups === undefined) {
    return value
  }
  const { date, time, fraction = "" } = groups
  const millis = fraction.padEnd(3, "0").slice(0, 3)
  return `${date}T${time}.${millis}Z`
}

/** Trino's text form of a `timestamp(p) with time zone` value. */
const TRINO_TIMESTAMP_TZ =
  /^(?<date>\d{4}-\d{2}-\d{2}) (?<time>\d{2}:\d{2}:\d{2})(?:\.(?<fraction>\d+))? (?<zone>\S+)$/u

/** A fixed offset such as `+05:30`. */
const FIXED_OFFSET = /^(?<sign>[+-])(?<hours>\d{2}):(?<minutes>\d{2})$/u

const zoneFormatters = new Map<string, Intl.DateTimeFormat | null>()
const warnedZones = new Set<string>()

/** Returns the formatter for a zone id, or `null` when the runtime does not know it. */
function zoneFormatter(zone: string): Intl.DateTimeFormat | null {
  const cached = zoneFormatters.get(zone)
  if (cached !== undefined) {
    return cached
  }
  let formatter: Intl.DateTimeFormat | null = null
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    })
  } catch {
    formatter = null
  }
  zoneFormatters.set(zone, formatter)
  return formatter
}

/** Milliseconds since the epoch for a UTC calendar time, also for years below 100. */
function utcMillis(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): number {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(hour, minute, second, 0)
  return date.getTime()
}

/** The UTC offset in milliseconds that `formatter`'s zone has at `instant`. */
function zoneOffsetAt(formatter: Intl.DateTimeFormat, instant: number): number {
  const parts: Record<string, number> = {}
  for (const part of formatter.formatToParts(new Date(instant))) {
    if (part.type !== "literal") {
      parts[part.type] = Number(part.value)
    }
  }
  const local = utcMillis(
    parts.year ?? 0,
    parts.month ?? 1,
    parts.day ?? 1,
    parts.hour ?? 0,
    parts.minute ?? 0,
    parts.second ?? 0
  )
  return local - Math.floor(instant / 1000) * 1000
}

const ONE_DAY = 86_400_000

/**
 * Finds the UTC instant of a local wall-clock time in a zone. The offsets
 * valid a day before and a day after come from `Intl.DateTimeFormat`; of the
 * candidates that map back to the same offset, the larger one (the earlier
 * instant) wins when the local time occurs twice.
 */
function zonedToUtc(formatter: Intl.DateTimeFormat, local: number): number {
  const candidates = [
    ...new Set([
      zoneOffsetAt(formatter, local - ONE_DAY),
      zoneOffsetAt(formatter, local + ONE_DAY),
    ]),
  ].toSorted((a, b) => b - a)
  for (const offset of candidates) {
    if (zoneOffsetAt(formatter, local - offset) === offset) {
      return local - offset
    }
  }
  // The local time does not exist (spring-forward gap); use the offset before it.
  return local - (candidates.at(-1) ?? 0)
}

/** Parses the date and time text of a timestamp as a UTC calendar time. */
function parseLocal(date: string, time: string): number {
  const [year, month, day] = date.split("-").map(Number)
  const [hour, minute, second] = time.split(":").map(Number)
  return utcMillis(
    year ?? 0,
    month ?? 1,
    day ?? 1,
    hour ?? 0,
    minute ?? 0,
    second ?? 0
  )
}

/**
 * Resolves a local wall-clock time in a zone (fixed offset, `UTC` or region
 * id) to a UTC instant, or `null` with a one-time warning for an unknown zone.
 */
function resolveInstant(
  local: number,
  zone: string,
  path: string
): number | null {
  const fixed = FIXED_OFFSET.exec(zone)?.groups
  if (fixed !== undefined) {
    const offset =
      (Number(fixed.hours) * 60 + Number(fixed.minutes)) *
      60_000 *
      (fixed.sign === "-" ? -1 : 1)
    return local - offset
  }
  if (zone === "UTC" || zone === "Z") {
    return local
  }
  const formatter = zoneFormatter(zone)
  if (formatter === null) {
    if (!warnedZones.has(zone)) {
      warnedZones.add(zone)
      // eslint-disable-next-line no-console
      console.warn(
        `Trino adapter: unknown time zone "${zone}" in a timestamp with time zone at "${path}"; the value is returned as null.`
      )
    }
    return null
  }
  return zonedToUtc(formatter, local)
}

/**
 * Converts Trino's `timestamp(p) with time zone` text
 * (`2026-11-26 09:00:00.123 Europe/Berlin`) into an ISO 8601 UTC string with
 * millisecond precision. Fixed offsets and `UTC` convert directly; a region
 * zone is resolved with `Intl.DateTimeFormat`.
 *
 * The text carries no offset for a region zone. In the hour a zone repeats
 * when its clocks go back (for example 02:00 to 02:59 on 2026-10-25 in
 * `Europe/Berlin`) the earlier instant is chosen, so a value from the second
 * pass of that hour can be one hour off.
 *
 * A zone the runtime does not know gives `null` and one warning per zone id
 * and process, naming the zone and the column path. A value in any other
 * form is kept unchanged.
 */
function toIsoTimestampTz(value: unknown, path: string): unknown {
  if (typeof value !== "string") {
    return value
  }
  const groups = TRINO_TIMESTAMP_TZ.exec(value)?.groups
  if (groups === undefined) {
    return value
  }
  const { date, time, fraction = "", zone = "" } = groups
  const local = parseLocal(date ?? "", time ?? "")
  const millis = Number(fraction.padEnd(3, "0").slice(0, 3))
  const instant = resolveInstant(local, zone, path)
  if (instant === null) {
    return null
  }
  return new Date(instant + millis).toISOString()
}

/**
 * Normalizes a value nested inside a `ROW` or an `ARRAY`: like
 * {@link normalizeRowValue}, and a `timestamp` value becomes an ISO string;
 * so does a `timestamp with time zone` value. Top-level timestamps are not
 * touched; the read query converts top-level `DateTime` fields itself.
 */
function normalizeNested(
  value: unknown,
  signature: ClientTypeSignature | undefined,
  path: string
): unknown {
  const rawType = signature?.rawType.toLowerCase()
  if (rawType === "timestamp") {
    return toIsoTimestamp(value)
  }
  if (rawType === "timestamp with time zone") {
    return toIsoTimestampTz(value, path)
  }
  return normalizeRowValue(value, signature, path)
}

/**
 * Normalizes a value against its Trino type signature: a `ROW` array becomes
 * an object keyed by field name, an `ARRAY` is normalized element by element,
 * a `timestamp` or `timestamp with time zone` inside a row or an array becomes
 * an ISO 8601 UTC string, and
 * everything else (including a `ROW` that already is an object and a
 * top-level timestamp) is kept.
 *
 * @param value - The value as delivered by the Trino client.
 * @param signature - The column's or field's type signature, when known.
 * @param path - The column name (and field path) used in warnings.
 * @returns The value with nested `ROW` values converted to objects.
 * @throws {Error} When a `ROW` array does not match its signature's fields.
 */
export function normalizeRowValue(
  value: unknown,
  signature: ClientTypeSignature | undefined,
  path = ""
): unknown {
  if (signature === undefined || value === null || value === undefined) {
    return value
  }
  const rawType = signature.rawType.toLowerCase()
  if (rawType === "row" && Array.isArray(value)) {
    return zipRowFields(value, signature, path)
  }
  if (rawType === "array" && Array.isArray(value)) {
    const [parameter] = signature.arguments
    if (parameter?.kind !== "TYPE") {
      return value
    }
    return value.map((element) =>
      normalizeNested(element, parameter.value, `${path}[]`)
    )
  }
  return value
}
