import type { ClientTypeSignature } from "@lakeql/trino-client"
import { describe, expect, it, vi } from "vitest"

import { normalizeRowValue } from "../src/row-values"

function row(fields: [string, ClientTypeSignature][]): ClientTypeSignature {
  return {
    rawType: "row",
    arguments: fields.map(([name, typeSignature]) => ({
      kind: "NAMED_TYPE",
      value: { fieldName: { name }, typeSignature },
    })),
  }
}

const varchar: ClientTypeSignature = { rawType: "varchar", arguments: [] }
const integer: ClientTypeSignature = { rawType: "integer", arguments: [] }
function array(item: ClientTypeSignature): ClientTypeSignature {
  return { rawType: "array", arguments: [{ kind: "TYPE", value: item }] }
}
function timestamp(precision: number): ClientTypeSignature {
  return {
    rawType: "timestamp",
    arguments: [{ kind: "LONG", value: precision }],
  }
}

describe(normalizeRowValue, () => {
  it("zips a positional ROW with the field names of its signature", () => {
    const signature = row([
      ["street name", varchar],
      ["city", varchar],
    ])
    expect(
      normalizeRowValue(["Main Street", "Berlin"], signature)
    ).toStrictEqual({ "street name": "Main Street", city: "Berlin" })
  })

  it("normalizes a ROW nested in a ROW and in an ARRAY", () => {
    const signature = row([
      ["label", varchar],
      [
        "lines",
        array(
          row([
            ["sku code", varchar],
            ["quantity", integer],
          ])
        ),
      ],
    ])
    expect(
      normalizeRowValue(
        [
          "A",
          [
            ["SKU 1", 2],
            ["SKU 2", 3],
          ],
        ],
        signature
      )
    ).toStrictEqual({
      label: "A",
      lines: [
        { "sku code": "SKU 1", quantity: 2 },
        { "sku code": "SKU 2", quantity: 3 },
      ],
    })
  })

  it("keeps a ROW that already is an object", () => {
    const value = { city: "Berlin" }
    expect(normalizeRowValue(value, row([["city", varchar]]))).toBe(value)
  })

  it("passes null, scalars and arrays of scalars through", () => {
    expect(normalizeRowValue(null, row([["city", varchar]]))).toBeNull()
    expect(normalizeRowValue("x", varchar)).toBe("x")
    expect(normalizeRowValue([1, 2], array(integer))).toStrictEqual([1, 2])
    expect(normalizeRowValue(["x"], undefined)).toStrictEqual(["x"])
  })

  it("keeps the positional array when a field has no name", () => {
    const signature: ClientTypeSignature = {
      rawType: "row",
      arguments: [{ kind: "NAMED_TYPE", value: { typeSignature: varchar } }],
    }
    expect(normalizeRowValue(["x"], signature)).toStrictEqual(["x"])
  })

  it("keeps a field named like an object prototype key as an own key", () => {
    const value = normalizeRowValue(
      ["x"],
      row([["__proto__", varchar]])
    ) as Record<string, unknown>
    expect(Object.keys(value)).toStrictEqual(["__proto__"])
  })

  it("converts nested timestamps to ISO UTC with millisecond precision", () => {
    const signature = row([
      ["seen at", timestamp(3)],
      ["events", array(row([["at", timestamp(6)]]))],
      ["days", array(timestamp(0))],
    ])
    expect(
      normalizeRowValue(
        [
          "2026-11-26 09:00:00.123",
          [["2026-11-26 09:00:00.123456"], [null]],
          ["2026-01-01 00:00:00"],
        ],
        signature
      )
    ).toStrictEqual({
      "seen at": "2026-11-26T09:00:00.123Z",
      events: [{ at: "2026-11-26T09:00:00.123Z" }, { at: null }],
      days: ["2026-01-01T00:00:00.000Z"],
    })
  })

  it("pads a short fraction and keeps an unexpected timestamp form", () => {
    const signature = row([
      ["a", timestamp(1)],
      ["b", timestamp(3)],
    ])
    expect(
      normalizeRowValue(
        ["2026-11-26 09:00:00.5", "+12345-01-01 00:00:00"],
        signature
      )
    ).toStrictEqual({
      a: "2026-11-26T09:00:00.500Z",
      b: "+12345-01-01 00:00:00",
    })
  })

  it("leaves a top-level timestamp unchanged", () => {
    expect(normalizeRowValue("2026-11-26 09:00:00.123", timestamp(3))).toBe(
      "2026-11-26 09:00:00.123"
    )
  })

  describe("nested timestamp with time zone", () => {
    const tz: ClientTypeSignature = {
      rawType: "timestamp with time zone",
      arguments: [{ kind: "LONG", value: 3 }],
    }
    const signature = row([["at", tz]])
    const convert = (text: string | null): unknown =>
      (normalizeRowValue([text], signature) as { at: unknown }).at

    it("converts a region zone in winter, in summer and in the ambiguous hour", () => {
      expect(convert("2026-11-26 09:00:00.123 Europe/Berlin")).toBe(
        "2026-11-26T08:00:00.123Z"
      )
      expect(convert("2026-07-01 09:00:00 Europe/Berlin")).toBe(
        "2026-07-01T07:00:00.000Z"
      )
      // 02:30 happens twice on 2026-10-25; the earlier instant (+02:00) wins.
      expect(convert("2026-10-25 02:30:00 Europe/Berlin")).toBe(
        "2026-10-25T00:30:00.000Z"
      )
      expect(convert("2026-10-25 03:30:00 Europe/Berlin")).toBe(
        "2026-10-25T02:30:00.000Z"
      )
      expect(convert("2026-10-25 01:59:59 Europe/Berlin")).toBe(
        "2026-10-24T23:59:59.000Z"
      )
    })

    it("converts fixed offsets and UTC directly", () => {
      expect(convert("2026-11-26 09:00:00.5 +05:30")).toBe(
        "2026-11-26T03:30:00.500Z"
      )
      expect(convert("2026-11-26 09:00:00 -08:00")).toBe(
        "2026-11-26T17:00:00.000Z"
      )
      expect(convert("2026-11-26 09:00:00.123456 UTC")).toBe(
        "2026-11-26T09:00:00.123Z"
      )
    })

    it("converts inside arrays and passes null through", () => {
      expect(
        normalizeRowValue(
          [["2026-07-01 09:00:00 Europe/Berlin", null]],
          row([["events", array(tz)]])
        )
      ).toStrictEqual({ events: ["2026-07-01T07:00:00.000Z", null] })
    })

    it("returns null and warns once per zone for an unknown zone", () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      try {
        const value = normalizeRowValue(
          ["2026-07-01 09:00:00 Mars/Olympus"],
          row([["at", tz]]),
          "events"
        ) as { at: unknown }
        expect(value.at).toBeNull()
        expect(warn).toHaveBeenCalledOnce()
        const message = String(warn.mock.calls[0]?.[0])
        expect(message).toContain("Mars/Olympus")
        expect(message).toContain("events.at")

        normalizeRowValue(
          ["2026-07-02 09:00:00 Mars/Olympus"],
          row([["at", tz]]),
          "other"
        )
        expect(warn).toHaveBeenCalledOnce()
      } finally {
        warn.mockRestore()
      }
    })
  })

  it("throws when the value count does not match the field count", () => {
    expect(() =>
      normalizeRowValue(
        ["x"],
        row([
          ["a", varchar],
          ["b", varchar],
        ])
      )
    ).toThrow(/does not match field count/u)
  })
})
