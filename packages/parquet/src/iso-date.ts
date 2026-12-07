/**
 * Strict ISO 8601 parsing shared by the Parquet row transform, the storage
 * partitioning and the Trino INSERT strategy.
 *
 * @module
 */

const ISO_DATE_PATTERN =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:T(?<hour>\d{2}):(?<minute>\d{2}):\d{2}(?:\.\d+)?(?<zone>Z|[+-]\d{2}:\d{2})?)?$/u

/** The number of days of a month; `month` is 1 to 12. */
function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    return leap ? 29 : 28
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/**
 * Parses ISO 8601 date (YYYY-MM-DD) or datetime (YYYY-MM-DDTHH:mm:ss with an
 * optional fraction and an optional `Z` or `+HH:mm` offset) strings.
 *
 * A day that the calendar does not have (`2026-02-30`) or a time that does not
 * exist (`24:00`) is not rounded to the next valid one. A datetime without an
 * offset is read as UTC, so the result does not depend on the time zone of the
 * server.
 *
 * @param value - The value to parse.
 * @returns The date, or `null` for a value that is not an ISO date or does not
 *   exist in the calendar.
 */
export function parseISODate(value: string): Date | null {
  const groups = ISO_DATE_PATTERN.exec(value)?.groups
  if (groups === undefined) {
    return null
  }
  const year = Number(groups["year"])
  const month = Number(groups["month"])
  const day = Number(groups["day"])
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    Number(groups["hour"] ?? 0) > 23 ||
    Number(groups["minute"] ?? 0) > 59
  ) {
    return null
  }
  const hasTime = groups["hour"] !== undefined
  const hasZone = groups["zone"] !== undefined
  const date = new Date(hasTime && !hasZone ? `${value}Z` : value)
  return Number.isNaN(date.getTime()) ? null : date
}
