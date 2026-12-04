import * as fc from "fast-check"
import { afterEach, describe, expect, it, vi } from "vitest"

import { parseISODate } from "../src/write-pipeline"

const pad = (value: number, length = 2): string =>
  String(value).padStart(length, "0")

/** The number of days of a month in the proleptic Gregorian calendar. */
function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

describe("parseISODate calendar", () => {
  it.each([
    "2026-02-30",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "2026-01-00",
    "2026-06-15T24:00:00Z",
    "2026-06-15T10:60:00Z",
    "2026-02-30T10:00:00Z",
    "2026-02-30T10:00:00",
  ])("rejects the impossible value %j", (value) => {
    expect(parseISODate(value)).toBeNull()
  })

  it.each([
    ["2024-02-29", "2024-02-29T00:00:00.000Z"],
    ["2000-02-29", "2000-02-29T00:00:00.000Z"],
    ["2026-12-31", "2026-12-31T00:00:00.000Z"],
    ["2026-06-15T23:59:59Z", "2026-06-15T23:59:59.000Z"],
  ])("accepts the possible value %j", (value, iso) => {
    expect(parseISODate(value)?.toISOString()).toBe(iso)
  })

  it("accepts every day of every month and rejects the first day after it", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9999 }),
        fc.integer({ min: 1, max: 12 }),
        (year, month) => {
          const last = daysInMonth(year, month)
          const text = (day: number): string =>
            `${pad(year, 4)}-${pad(month)}-${pad(day)}`
          expect(parseISODate(text(last))?.getUTCDate()).toBe(last)
          expect(parseISODate(text(last + 1))).toBeNull()
        }
      ),
      { numRuns: 300 }
    )
  })
})

describe("parseISODate time zone", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  const zoneLess = fc
    .tuple(
      fc.integer({ min: 1971, max: 2100 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 28 }),
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 0, max: 59 }),
      fc.integer({ min: 0, max: 59 })
    )
    .map(
      ([year, month, day, hour, minute, second]) =>
        `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`
    )

  it("reads a value without a zone as UTC", () => {
    expect(parseISODate("2026-06-15T10:30:00")?.toISOString()).toBe(
      "2026-06-15T10:30:00.000Z"
    )
  })

  it("gives the same instant whatever time zone the server runs in", () => {
    fc.assert(
      fc.property(
        zoneLess,
        fc.constantFrom(
          "UTC",
          "Asia/Tokyo",
          "America/Los_Angeles",
          "Europe/Berlin",
          "Pacific/Chatham"
        ),
        (value, timeZone) => {
          vi.stubEnv("TZ", timeZone)
          expect(parseISODate(value)?.toISOString()).toBe(`${value}.000Z`)
        }
      ),
      { numRuns: 200 }
    )
  })

  it("keeps an explicit offset", () => {
    vi.stubEnv("TZ", "Asia/Tokyo")
    expect(parseISODate("2026-06-15T10:30:00+02:00")?.toISOString()).toBe(
      "2026-06-15T08:30:00.000Z"
    )
  })
})
