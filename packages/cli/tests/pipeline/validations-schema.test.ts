import type { FieldDefinition } from "@lakeql/schema-generator/endpoint-schema"
import ts from "typescript"
import { describe, expect, it } from "vitest"

import { generateValidationsSchema } from "@/pipeline/validations-schema"

/**
 * Helper to print AST nodes to a string for assertion.
 */
function printNodes(nodes: ts.Node[]): string {
  const printer = ts.createPrinter({
    newLine: ts.NewLineKind.LineFeed,
    omitTrailingSemicolon: true,
  })
  const sourceFile = ts.createSourceFile(
    "test.ts",
    "",
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TS
  )
  return nodes
    .map((node) => printer.printNode(ts.EmitHint.Unspecified, node, sourceFile))
    .join("\n\n")
}

describe(generateValidationsSchema, () => {
  it("returns null when no fields have validations", () => {
    const fields: FieldDefinition[] = [
      { name: "name", type: "String" },
      { name: "age", type: "Integer", options: { required: true } },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).toBeNull()
  })

  it("returns null when fields have empty validations array", () => {
    const fields: FieldDefinition[] = [
      {
        name: "name",
        type: "String",
        options: { validations: [] },
      },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).toBeNull()
  })

  it("generates Zod import and exported schema", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).not.toBeNull()

    const output = printNodes(result as ts.Node[])
    expect(output).toContain('import { z } from "zod"')
    expect(output).toContain("export const validationSchema")
  })

  it("derives z.string() for String type", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().email()")
  })

  it("derives z.number().int() for Integer type", () => {
    const fields: FieldDefinition[] = [
      {
        name: "age",
        type: "Integer",
        options: { required: true, validations: [{ type: "min", value: 0 }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.number().int().min(0)")
  })

  it("derives z.number() for Float type", () => {
    const fields: FieldDefinition[] = [
      {
        name: "score",
        type: "Float",
        options: {
          required: true,
          validations: [{ type: "max", value: 100 }],
        },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.number().max(100)")
  })

  it("derives z.boolean() for Boolean type", () => {
    const fields: FieldDefinition[] = [
      {
        name: "active",
        type: "Boolean",
        options: { required: true, validations: [{ type: "email" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    // Boolean base type — though email refinement is semantically odd,
    // the generator follows the definition literally
    expect(output).toContain("z.boolean()")
  })

  it("derives z.string().datetime() for DateTime type", () => {
    const fields: FieldDefinition[] = [
      {
        name: "created_at",
        type: "DateTime",
        options: { required: true, validations: [{ type: "uuid" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().datetime().uuid()")
  })

  it("chains multiple validation refinements", () => {
    const fields: FieldDefinition[] = [
      {
        name: "age",
        type: "Integer",
        options: {
          required: true,
          validations: [
            { type: "min", value: 0 },
            { type: "max", value: 150 },
          ],
        },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.number().int().min(0).max(150)")
  })

  it("adds .nullish() when options.required is false", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: false, validations: [{ type: "email" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().email().nullish()")
  })

  it("adds .nullish() when options.required is not set", () => {
    const fields: FieldDefinition[] = [
      {
        name: "website",
        type: "String",
        options: { validations: [{ type: "url" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().url().nullish()")
  })

  it("does not add .nullish() when options.required is true", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().email()")
    expect(output).not.toContain("nullish")
  })

  it("handles regex validation with pattern", () => {
    const fields: FieldDefinition[] = [
      {
        name: "code",
        type: "String",
        options: {
          required: true,
          validations: [{ type: "regex", pattern: "^[A-Z]{3}$" }],
        },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().regex(new RegExp(")
    expect(output).toContain("^[A-Z]{3}$")
  })

  it("handles uuid validation", () => {
    const fields: FieldDefinition[] = [
      {
        name: "id",
        type: "String",
        options: { required: true, validations: [{ type: "uuid" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("z.string().uuid()")
  })

  it("only includes fields that have validations in the schema", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
      { name: "name", type: "String", options: { required: true } },
      {
        name: "website",
        type: "String",
        options: { validations: [{ type: "url" }] },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])

    expect(output).toContain("email:")
    expect(output).toContain("website:")
    expect(output).not.toContain("name:")
  })

  it("generates z.object with multiple fields", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
      {
        name: "age",
        type: "Integer",
        options: {
          required: false,
          validations: [
            { type: "min", value: 0 },
            { type: "max", value: 150 },
          ],
        },
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])

    expect(output).toContain("z.object(")
    expect(output).toContain("email: z.string().email()")
    expect(output).toContain("age: z.number().int().min(0).max(150).nullish()")
  })

  it("returns null when only nested fields exist but none have validations", () => {
    const fields: FieldDefinition[] = [
      {
        name: "metadata",
        type: "Object",
        fields: [
          { name: "source", type: "String", options: { required: true } },
        ],
      },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).toBeNull()
  })

  it("emits validations for a field nested inside an Object", () => {
    const fields: FieldDefinition[] = [
      {
        name: "metadata",
        type: "Object",
        options: { required: true },
        fields: [
          {
            name: "contact_email",
            type: "String",
            options: { required: true, validations: [{ type: "email" }] },
          },
          { name: "source", type: "String", options: { required: true } },
        ],
      },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).not.toBeNull()

    const output = printNodes(result as ts.Node[])
    expect(output).toContain("metadata: z.object(")
    expect(output).toContain("contact_email: z.string().email()")
    // Nested field without validations is omitted
    expect(output).not.toContain("source:")
  })

  it("accepts an omitted optional field and null, and still validates a present value", async () => {
    const fields: FieldDefinition[] = [
      {
        name: "website",
        type: "String",
        options: { validations: [{ type: "url" }] },
      },
    ]
    const output = printNodes(generateValidationsSchema(fields) as ts.Node[])
    const expression = /website: (?<zod>.+),?$/mu.exec(output)?.groups?.zod
    expect(expression).toBe("z.string().url().nullish()")

    const { z } = await import("zod")
    const schema = z.object({ website: z.string().url().nullish() })
    expect(schema.safeParse({}).success).toBeTruthy()
    expect(schema.safeParse({ website: null }).success).toBeTruthy()
    expect(schema.safeParse({ website: "not a url" }).success).toBeFalsy()
  })

  it("wraps a nested Object in .nullish() when the parent is not required", () => {
    const fields: FieldDefinition[] = [
      {
        name: "metadata",
        type: "Object",
        fields: [
          {
            name: "contact_email",
            type: "String",
            options: { required: true, validations: [{ type: "email" }] },
          },
        ],
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("metadata: z.object(")
    expect(output).toContain(".nullish()")
  })

  it("emits validations for a field nested inside an Array-of-Object", () => {
    const fields: FieldDefinition[] = [
      {
        name: "dimensions",
        type: "Array",
        options: { required: true },
        items: {
          type: "Object",
          fields: [
            {
              name: "key",
              type: "String",
              options: {
                required: true,
                validations: [{ type: "min", value: 1 }],
              },
            },
            { name: "value", type: "Float", options: { required: true } },
          ],
        },
      },
    ]

    const result = generateValidationsSchema(fields)
    expect(result).not.toBeNull()

    const output = printNodes(result as ts.Node[])
    const collapsed = output.replaceAll(/\s+/gu, "")
    expect(collapsed).toContain("dimensions:z.array(z.object(")
    expect(output).toContain("key: z.string().min(1)")
    expect(output).not.toContain("value:")
  })

  it("emits validations for deeply nested Object fields", () => {
    const fields: FieldDefinition[] = [
      {
        name: "metadata",
        type: "Object",
        options: { required: true },
        fields: [
          {
            name: "nested_obj",
            type: "Object",
            options: { required: true },
            fields: [
              {
                name: "deep_url",
                type: "String",
                options: { required: true, validations: [{ type: "url" }] },
              },
            ],
          },
        ],
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("metadata: z.object(")
    expect(output).toContain("nested_obj: z.object(")
    expect(output).toContain("deep_url: z.string().url()")
  })

  it("emits both root and nested validations together", () => {
    const fields: FieldDefinition[] = [
      {
        name: "email",
        type: "String",
        options: { required: true, validations: [{ type: "email" }] },
      },
      {
        name: "metadata",
        type: "Object",
        options: { required: true },
        fields: [
          {
            name: "homepage",
            type: "String",
            options: { required: true, validations: [{ type: "url" }] },
          },
        ],
      },
    ]

    const result = generateValidationsSchema(fields)
    const output = printNodes(result as ts.Node[])
    expect(output).toContain("email: z.string().email()")
    expect(output).toContain("metadata: z.object(")
    expect(output).toContain("homepage: z.string().url()")
  })

  it.each([
    ["min", -1, "min(-1)"],
    ["max", -0.5, "max(-0.5)"],
    ["min", -1e21, "min(-1e+21)"],
    ["max", 1e21, "max(1e+21)"],
  ] as const)(
    "prints a %s bound of %s as a valid literal",
    (type, value, call) => {
      const fields: FieldDefinition[] = [
        {
          name: "n",
          type: "Float",
          options: { validations: [{ type, value }] },
        },
      ]
      const result = generateValidationsSchema(fields)
      expect(result).not.toBeNull()
      const output = printNodes(result as ts.Node[])
      expect(output).toContain(`z.number().${call}`)
      const parsed = ts.transpileModule(output, {
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.Latest },
      })
      expect(parsed.diagnostics).toHaveLength(0)
    }
  )

  it("builds an integer check for UnsignedInteger bounds", () => {
    const result = generateValidationsSchema([
      {
        name: "count",
        type: "UnsignedInteger",
        options: {
          required: true,
          validations: [{ type: "max", value: 100 }],
        },
      },
    ])
    const output = printNodes(result ?? [])

    expect(output).toContain("count: z.number().int().max(100)")
  })
})
describe("generateValidationsSchema - Decimal fields", () => {
  it("uses z.any() as the base type, and rejects no validation kind for it", () => {
    const fields: FieldDefinition[] = [
      {
        name: "price",
        type: "Decimal",
        options: {
          precision: 10,
          scale: 2,
          // `min` is rejected by the validator; the generator only has to
          // fall back to z.any().
          validations: [{ type: "min", value: 0 }],
        },
      },
    ]
    const result = generateValidationsSchema(fields)
    expect(result).not.toBeNull()
    expect(printNodes(result as ts.Node[])).toContain("price: z.any()")
  })
})
