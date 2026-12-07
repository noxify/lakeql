import { describe, expect, it } from "vitest"

import { deriveNames } from "@/pipeline/derive-names"

const SCHEMA = "analytics_sales"
const TABLE = "order_line_items"

describe("deriveNames name prefixing", () => {
  describe("without a prefix (backward compatibility)", () => {
    it("produces the current R3 worked-example names", () => {
      const result = deriveNames(SCHEMA, TABLE)

      // The current (unset) mutation name joins `create` with the lower-cased
      // schema segment, so the seam stays lowercase (`createanalytics…`). Captured
      // verbatim to lock in R6 byte-for-byte backward compatibility.
      expect(result).toStrictEqual({
        baseClassName: "AnalyticsSales_OrderLineItems",
        queryName: "analyticsSalesOrderLineItems",
        mutationName: "createanalyticsSalesOrderLineItems",
      })
    })

    it("is identical whether namePrefix is omitted or undefined", () => {
      expect(deriveNames(SCHEMA, TABLE, undefined)).toStrictEqual(
        deriveNames(SCHEMA, TABLE)
      )
    })
  })

  describe("with a prefix", () => {
    it("prepends the R3 worked-example prefix per target context", () => {
      const result = deriveNames(SCHEMA, TABLE, "trino")

      expect(result).toStrictEqual({
        baseClassName: "Trino_AnalyticsSales_OrderLineItems",
        queryName: "trinoAnalyticsSalesOrderLineItems",
        mutationName: "createTrinoAnalyticsSalesOrderLineItems",
      })
    })

    it("normalizes mixed-case prefixes identically", () => {
      const lower = deriveNames(SCHEMA, TABLE, "trino")
      const upper = deriveNames(SCHEMA, TABLE, "Trino")
      const screaming = deriveNames(SCHEMA, TABLE, "TRINO")

      expect(upper).toStrictEqual(lower)
      expect(screaming).toStrictEqual(lower)
    })
  })

  describe("empty / whitespace prefix is treated as unset", () => {
    it.each(["", "   ", "\t\n"])("treats %j as no prefix", (prefix) => {
      expect(deriveNames(SCHEMA, TABLE, prefix)).toStrictEqual(
        deriveNames(SCHEMA, TABLE)
      )
    })

    it("trims surrounding whitespace before prefixing", () => {
      expect(deriveNames(SCHEMA, TABLE, "  trino  ")).toStrictEqual(
        deriveNames(SCHEMA, TABLE, "trino")
      )
    })
  })

  describe("invalid prefix fails fast", () => {
    // Each of these camel-cases to something that is not a valid GraphQL name:
    // "---"/"_"/"!!!" -> "" (empty), "1x"/"123" -> digit-leading, the non-ASCII
    // cases retain letters camelCase cannot fold to ASCII ("a日", "Ωmega" ->
    // "ωmega", "日本a"), and "x_€" camel-cases to "x€" (lodash/compat keep the
    // symbol as a word char), which the GraphQL name grammar rejects. The check
    // runs the same toCamelCase (es-toolkit/compat camelCase, lodash-identical)
    // that deriveNames uses, so it cannot drift from the generated names.
    it.each(["---", "_", "!!!", "1x", "123", "a日", "Ωmega", "日本a", "x_€"])(
      "throws for namePrefix %j",
      (prefix) => {
        expect(() => deriveNames(SCHEMA, TABLE, prefix)).toThrow(
          /invalid namePrefix/iu
        )
      }
    )

    it("names the data source and the offending prefix in the error", () => {
      expect(() => deriveNames(SCHEMA, TABLE, "1x", "trino_source")).toThrow(
        /"trino_source".*"1x"|"1x".*"trino_source"/iu
      )
    })
  })

  describe("deburrable prefix is accepted", () => {
    // toCamelCase folds Latin diacritics and ligatures to ASCII, so these
    // normalize to valid GraphQL names and must be accepted.
    it.each([
      ["é1", "e1"],
      ["über", "uber"],
      ["café", "cafe"],
    ])("accepts %j (camelCases to %j)", (prefix) => {
      expect(() => deriveNames(SCHEMA, TABLE, prefix)).not.toThrow()
    })

    it("prefixes names from a deburrable prefix", () => {
      const result = deriveNames(SCHEMA, TABLE, "über")

      expect(result.baseClassName).toBe("Uber_AnalyticsSales_OrderLineItems")
      expect(result.queryName).toBe("uberAnalyticsSalesOrderLineItems")
    })
  })
})

describe("deriveNames schema and table sanitizing", () => {
  it.each([
    [
      "_1",
      "orders",
      {
        baseClassName: "_1_Orders",
        queryName: "_1Orders",
        mutationName: "create_1Orders",
      },
    ],
    [
      "public",
      "_2024",
      {
        baseClassName: "Public__2024",
        queryName: "public_2024",
        mutationName: "createpublic_2024",
      },
    ],
    [
      "_",
      "_",
      {
        baseClassName: "Field_Field",
        queryName: "fieldField",
        mutationName: "createfieldField",
      },
    ],
    [
      "public",
      "日本",
      {
        baseClassName: "Public_Ri_Ben",
        queryName: "publicRi_Ben",
        mutationName: "createpublicRi_Ben",
      },
    ],
    [
      "1x",
      "my€",
      {
        baseClassName: "_1X_MyEU",
        queryName: "_1XMyEU",
        mutationName: "create_1XMyEU",
      },
    ],
  ])("names %j.%j with valid GraphQL names", (schema, table, expected) => {
    const result = deriveNames(schema, table)
    expect(result).toStrictEqual(expected)
    for (const name of Object.values(result)) {
      expect(name).toMatch(/^[_A-Za-z][_0-9A-Za-z]*$/u)
    }
  })

  it("keeps the sanitized names valid with a prefix", () => {
    expect(deriveNames("_1", "_", "trino")).toStrictEqual({
      baseClassName: "Trino__1_Field",
      queryName: "trino_1Field",
      mutationName: "createTrino_1Field",
    })
  })
})
