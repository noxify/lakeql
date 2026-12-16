import { describe, expect, it } from "vitest"

import { validateEndpointDefinition } from "../src/endpoint-schema"

/** A minimal valid definition, with `overrides` merged over it. */
function definition(overrides: Record<string, unknown> = {}) {
  return {
    version: "2.0",
    tableName: "order_line_items",
    catalog: "hive",
    schema: "analytics_sales",
    fields: [{ name: "order_id", type: "String" }],
    ...overrides,
  }
}

/** A definition with a String `id` field followed by `extra` fields. */
function withFields(...extra: unknown[]) {
  return definition({ fields: [{ name: "id", type: "String" }, ...extra] })
}

/** Validates and returns the issues, failing the test when valid. */
function issuesOf(value: unknown) {
  const result = validateEndpointDefinition(value)
  expect(result.ok).toBeFalsy()
  return result.ok ? [] : result.issues
}

/** An Object field with one String child, mapped to `column`. */
function obj(name: string, column: string) {
  return {
    name,
    column,
    type: "Object",
    fields: [{ name: "x", type: "String" }],
  }
}

/** Whether a definition passes validation. */
function isValid(value: unknown): boolean {
  return validateEndpointDefinition(value).ok
}

describe("validations fit the field type", () => {
  it.each([
    ["Integer", { type: "email" }],
    ["Boolean", { type: "url" }],
    ["Float", { type: "uuid" }],
    ["Date", { type: "regex", pattern: "x" }],
    ["DateTime", { type: "email" }],
  ])("rejects %s with %j", (type, validation) => {
    const issues = issuesOf(
      withFields({ name: "a", type, options: { validations: [validation] } })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "validation_fit",
      path: ["fields", 1, "options", "validations", 0, "type"],
    })
    expect(issues[0]?.message).toContain(`"${validation.type}"`)
    expect(issues[0]?.message).toContain(type)
  })

  it.each(["Boolean", "Date", "DateTime"])("rejects min on %s", (type) => {
    const issues = issuesOf(
      withFields({
        name: "a",
        type,
        options: { validations: [{ type: "min", value: 1 }] },
      })
    )
    expect(issues.map((issue) => issue.kind)).toStrictEqual(["validation_fit"])
  })

  it("rejects any validation on Object and Array fields", () => {
    const issues = issuesOf(
      withFields(
        {
          name: "o",
          type: "Object",
          fields: [{ name: "x", type: "String" }],
          options: { validations: [{ type: "max", value: 1 }] },
        },
        {
          name: "l",
          type: "Array",
          items: { type: "String" },
          options: { validations: [{ type: "email" }] },
        }
      )
    )
    expect(issues.map((issue) => issue.path)).toStrictEqual([
      ["fields", 1, "options", "validations", 0, "type"],
      ["fields", 2, "options", "validations", 0, "type"],
    ])
  })

  it("rejects a misfit validation in a nested field", () => {
    const issues = issuesOf(
      withFields({
        name: "o",
        type: "Object",
        fields: [
          {
            name: "n",
            type: "Integer",
            options: { validations: [{ type: "email" }] },
          },
        ],
      })
    )
    expect(issues[0]).toMatchObject({
      kind: "validation_fit",
      path: ["fields", 1, "fields", 0, "options", "validations", 0, "type"],
    })
  })

  it("accepts the fitting validations", () => {
    expect(
      isValid(
        withFields(
          {
            name: "s",
            type: "String",
            options: {
              validations: [
                { type: "email" },
                { type: "url" },
                { type: "uuid" },
                { type: "regex", pattern: "x" },
                { type: "min", value: 1 },
                { type: "max", value: 5 },
              ],
            },
          },
          {
            name: "i",
            type: "Integer",
            options: {
              validations: [
                { type: "min", value: -5 },
                { type: "max", value: 5 },
              ],
            },
          },
          {
            name: "f",
            type: "Float",
            options: {
              validations: [
                { type: "min", value: -1.5 },
                { type: "max", value: 2.5 },
              ],
            },
          }
        )
      )
    ).toBeTruthy()
  })

  it("rejects min greater than max and accepts equal bounds", () => {
    const issues = issuesOf(
      withFields({
        name: "a",
        type: "String",
        options: {
          validations: [
            { type: "min", value: 10 },
            { type: "max", value: 1 },
          ],
        },
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "validation_fit",
      path: ["fields", 1, "options", "validations"],
    })
    expect(
      isValid(
        withFields({
          name: "a",
          type: "Float",
          options: {
            validations: [
              { type: "min", value: 3 },
              { type: "max", value: 3 },
            ],
          },
        })
      )
    ).toBeTruthy()
  })

  it("rejects a fractional bound on Integer and accepts it on Float", () => {
    const issues = issuesOf(
      withFields({
        name: "a",
        type: "Integer",
        options: { validations: [{ type: "min", value: 1.5 }] },
      })
    )
    expect(issues[0]).toMatchObject({
      kind: "validation_fit",
      path: ["fields", 1, "options", "validations", 0, "value"],
    })
    expect(
      isValid(
        withFields({
          name: "a",
          type: "Float",
          options: { validations: [{ type: "min", value: 1.5 }] },
        })
      )
    ).toBeTruthy()
  })
})

describe("BigInt and UnsignedInteger validations", () => {
  it("rejects min and max on a BigInt field with a clear message", () => {
    for (const type of ["min", "max"] as const) {
      const issues = issuesOf(
        withFields({
          name: "a",
          type: "BigInt",
          options: { validations: [{ type, value: 1 }] },
        })
      )

      expect(issues[0]).toMatchObject({
        kind: "validation_fit",
        path: ["fields", 1, "options", "validations", 0, "type"],
      })
      expect(issues[0]?.message).toContain("BigInt fields take no min or max")
    }
  })

  it("accepts a BigInt field without validations", () => {
    expect(isValid(withFields({ name: "a", type: "BigInt" }))).toBeTruthy()
  })

  it("rejects a negative bound and a fraction on UnsignedInteger", () => {
    const negative = issuesOf(
      withFields({
        name: "a",
        type: "UnsignedInteger",
        options: { validations: [{ type: "min", value: -1 }] },
      })
    )

    expect(negative[0]?.message).toContain("negative bound")

    const fractional = issuesOf(
      withFields({
        name: "a",
        type: "UnsignedInteger",
        options: { validations: [{ type: "max", value: 1.5 }] },
      })
    )

    expect(fractional[0]?.message).toContain("fractional bound")
  })

  it("accepts min and max on UnsignedInteger", () => {
    expect(
      isValid(
        withFields({
          name: "a",
          type: "UnsignedInteger",
          options: {
            validations: [
              { type: "min", value: 0 },
              { type: "max", value: 100 },
            ],
          },
        })
      )
    ).toBeTruthy()
  })
})

describe("GraphQL type name collisions", () => {
  it("rejects Object fields whose type names collide", () => {
    const issues = issuesOf(
      withFields(obj("address", "a1"), obj("Address", "a2"))
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "name_collision",
      path: ["fields", 2, "name"],
    })
    expect(issues[0]?.message).toContain("Address")
  })

  it("counts an Array of Object like an Object", () => {
    const issues = issuesOf(
      withFields(obj("geo", "g1"), {
        name: "GEO",
        column: "g2",
        type: "Array",
        items: { type: "Object", fields: [{ name: "x", type: "String" }] },
      })
    )
    expect(issues[0]).toMatchObject({ kind: "name_collision" })
  })

  it("detects a collision at a nested level and ignores scalars", () => {
    const issues = issuesOf(
      withFields({
        name: "outer",
        type: "Object",
        fields: [obj("a_b", "c1"), obj("a_B", "c2")],
      })
    )
    expect(issues[0]).toMatchObject({
      kind: "name_collision",
      path: ["fields", 1, "fields", 1, "name"],
    })
    expect(
      isValid(
        withFields(
          { name: "address", column: "a1", type: "String" },
          { name: "Address", column: "a2", type: "String" }
        )
      )
    ).toBeTruthy()
  })
})

describe("endpoint without a filterable field", () => {
  it("rejects an endpoint whose fields are all Array or Object", () => {
    const issues = issuesOf(
      definition({
        fields: [{ name: "tags", type: "Array", items: { type: "String" } }],
      })
    )
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({
      kind: "no_filterable_field",
      path: ["fields"],
    })
    expect(issues[0]?.message).toContain("filter")
  })

  it("accepts a scalar field next to containers", () => {
    expect(
      isValid(
        definition({
          fields: [
            { name: "tags", type: "Array", items: { type: "String" } },
            { name: "n", type: "Integer" },
          ],
        })
      )
    ).toBeTruthy()
  })
})
