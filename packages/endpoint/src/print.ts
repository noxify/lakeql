import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"

// Browser-safe by design: this module has no runtime imports (the Studio
// bundles it), only the type above.

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u

type Primitive = string | number | boolean | null

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isPrimitive(value: unknown): value is Primitive {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
}

/** Turns the JSON `fields` array into the record form, recursively. */
function arrayToFields(fields: unknown): unknown {
  if (!Array.isArray(fields)) {
    return fields
  }
  return Object.fromEntries(
    fields.map((field: unknown) => {
      if (!isRecord(field)) {
        return ["", field]
      }
      const { name, ...rest } = field
      if ("fields" in rest) {
        rest["fields"] = arrayToFields(rest["fields"])
      }
      const { items } = rest
      if (isRecord(items) && "fields" in items) {
        rest["items"] = { ...items, fields: arrayToFields(items["fields"]) }
      }
      return [String(name), rest]
    })
  )
}

/** Converts a definition to the shape of the `defineEndpoint` input. */
function toInput(
  definition: EndpointDefinitionFormat
): Record<string, unknown> {
  const { version: _version, ...rest } = definition
  const input: Record<string, unknown> = {
    ...rest,
    fields: arrayToFields(definition.fields),
  }
  const { mutation } = definition
  if (mutation && typeof mutation.partitioning === "string") {
    input["mutation"] = {
      ...mutation,
      partitioning: mutation.partitioning.split("/"),
    }
  }
  return input
}

function printKey(key: string): string {
  return IDENTIFIER.test(key) ? key : JSON.stringify(key)
}

/** Prints a primitive; JSON.stringify would turn `-0` into `0`. */
function printPrimitive(value: unknown): string {
  return Object.is(value, -0) ? "-0" : JSON.stringify(value)
}
function printValue(value: unknown, depth: number): string {
  if (isPrimitive(value)) {
    return printPrimitive(value)
  }
  const inner = "  ".repeat(depth + 1)
  const outer = "  ".repeat(depth)
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]"
    }
    if (value.every(isPrimitive)) {
      return `[${value.map((item) => printPrimitive(item)).join(", ")}]`
    }
    const lines = value.map((item) => `${inner}${printValue(item, depth + 1)},`)
    return `[\n${lines.join("\n")}\n${outer}]`
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(
      ([, item]) => item !== undefined
    )
    if (entries.length === 0) {
      return "{}"
    }
    if (entries.every(([, item]) => isPrimitive(item))) {
      const parts = entries.map(
        ([key, item]) => `${printKey(key)}: ${printPrimitive(item)}`
      )
      return `{ ${parts.join(", ")} }`
    }
    const lines = entries.map(
      ([key, item]) =>
        `${inner}${printKey(key)}: ${printValue(item, depth + 1)},`
    )
    return `{\n${lines.join("\n")}\n${outer}}`
  }
  return "undefined"
}

/**
 * Prints a valid endpoint definition as TypeScript source that calls
 * `defineEndpoint`, with `fields` as a record and the partitioning as an array
 * of segments.
 *
 * The output is deterministic and every key of the input is kept as given, so
 * evaluating the source yields a definition deep-equal to the input. It is not
 * formatted with Prettier; run your formatter over it.
 *
 * @param definition - A valid endpoint definition.
 * @returns The source of a module with a default export.
 */
export function printEndpointSource(
  definition: EndpointDefinitionFormat
): string {
  return `import { defineEndpoint } from "@lakeql/endpoint"\n\nexport default defineEndpoint(${printValue(toInput(definition), 0)})\n`
}
