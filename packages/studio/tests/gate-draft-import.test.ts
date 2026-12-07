import type { EndpointDefinitionFormat } from "@lakeql/schema-generator/endpoint-schema"
import { describe, expect, it, vi } from "vitest"

import {
  partitioningIssueMessages,
  toReadableIssues,
} from "@/components/studio/validation-readable"
import {
  evaluate,
  exportToJson,
  fromDefinition,
  importFromText,
  moveField,
  toDefinition,
} from "@/core"
import { createFreshState } from "@/core/model"
import type { StorageLike } from "@/core/persistence"
import { createPersistence, STORAGE_KEY } from "@/core/persistence"

import { defined, expectErr } from "./helpers"

function definition(
  fields: EndpointDefinitionFormat["fields"],
  partitioning = "region"
): EndpointDefinitionFormat {
  return {
    version: "2.0",
    tableName: "t",
    catalog: "c",
    schema: "s",
    fields,
    mutation: { loadStrategy: "append", basePath: "/d", partitioning },
  }
}

describe("a partition segment on a field that is not top-level", () => {
  const state = fromDefinition(
    definition([
      { name: "box", type: "Object", fields: [{ name: "y", type: "String" }] },
      { name: "region", type: "String" },
    ])
  )
  const moved = moveField(state, defined(state.fields[1]).id, {
    containerId: defined(state.fields[0]).id,
    beforeId: null,
  })

  it("keeps the move allowed but blocks the export", () => {
    const result = evaluate(moved)
    expect(result.validForExport).toBeFalsy()
    expect(result.unresolvedPartition).toMatchObject([
      { name: "region", reason: "nested" },
    ])
    expect(exportToJson(moved).ok).toBeFalsy()
  })

  it("shows the finding in the validations list and the partition picker", () => {
    const result = evaluate(moved)
    const messages = toReadableIssues(moved, result).map((i) => i.message)
    expect(messages.join("\n")).toContain("must be top-level")
    expect(partitioningIssueMessages(moved, result).join("\n")).toContain(
      "must be top-level"
    )
  })
})

describe("empty regex pattern in the gate", () => {
  it("rejects an empty pattern like the inline check", () => {
    const state = fromDefinition(
      definition(
        [
          {
            name: "code",
            type: "String",
            options: { validations: [{ type: "regex", pattern: "x" }] },
          },
        ],
        "code"
      )
    )
    const field = defined(state.fields[0])
    const empty = {
      ...state,
      fields: [
        {
          ...field,
          options: { validations: [{ type: "regex" as const, pattern: "" }] },
        },
      ],
    }
    const result = evaluate(empty)
    expect(result.validForExport).toBeFalsy()
    expect(result.badRegex).toMatchObject([{ pattern: "", fieldId: field.id }])
    expect(toDefinition(empty).fields).toHaveLength(1)
  })
})

describe("duplicate field with two same-named parents", () => {
  it("keeps the fieldId of the nested duplicate", () => {
    const state = fromDefinition(
      definition(
        [
          {
            name: "o",
            type: "Object",
            fields: [{ name: "x", type: "String" }],
          },
          {
            name: "o",
            type: "Object",
            fields: [{ name: "x", type: "String" }],
          },
        ],
        "o"
      )
    )
    const second = defined(state.fields[1])
    const dup = {
      ...state,
      fields: [
        defined(state.fields[0]),
        {
          ...second,
          fields: [
            ...defined(second.fields),
            { id: "dup-x", name: "x", type: "String" as const },
          ],
        },
      ],
    }
    const nested = evaluate(dup).duplicates.filter((d) => d.path.length > 0)
    expect(nested).toMatchObject([{ name: "x", path: ["o"], fieldId: "dup-x" }])
  })
})

describe("deeply nested import", () => {
  it("returns ok:false instead of throwing", () => {
    const depth = 3000
    const leaf = '{"name":"leaf","type":"String"}'
    const nested =
      '{"name":"o","type":"Object","fields":['.repeat(depth) +
      leaf +
      "]}".repeat(depth)
    const text = `{"version":"2.0","tableName":"t","catalog":"c","schema":"s","fields":[${nested}]}`
    expect(expectErr(importFromText(text)).errors.length).toBeGreaterThan(0)
  })
})

/** Stores a valid draft, then overwrites its state with `state`. */
function storageWith(state: unknown): StorageLike {
  const map = new Map<string, string>()
  const storage: StorageLike = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value)
    },
    removeItem: (key) => {
      map.delete(key)
    },
  }
  const writer = createPersistence({ storage, eventTarget: undefined })
  writer.save(createFreshState())
  writer.flush()
  writer.dispose()
  const stored = JSON.parse(defined(map.get(STORAGE_KEY))) as Record<
    string,
    { data: { state: unknown } }
  >
  for (const entry of Object.values(stored)) {
    entry.data.state = state
  }
  map.set(STORAGE_KEY, JSON.stringify(stored))
  return storage
}

describe("damaged draft restore", () => {
  it.each([
    ["null fields", { ...createFreshState(), fields: null }],
    ["missing fields", { ...createFreshState(), fields: undefined }],
    ["a field that is not an object", { ...createFreshState(), fields: [1] }],
  ])("starts fresh and degraded for %s", (_label, state) => {
    const onWarning = vi.fn<(message: string, cause?: unknown) => void>()
    const persistence = createPersistence({
      storage: storageWith(state),
      eventTarget: undefined,
      onWarning,
    })
    expect(persistence.restore()).toStrictEqual(createFreshState())
    expect(persistence.degraded).toBeTruthy()
    expect(onWarning).toHaveBeenCalledOnce()
    persistence.dispose()
  })

  it("still restores an unfinished draft with an empty field name", () => {
    const state = {
      ...createFreshState(),
      fields: [{ id: "a", name: "", type: "String" }],
    }
    const persistence = createPersistence({
      storage: storageWith(state),
      eventTarget: undefined,
    })
    expect(persistence.restore().fields).toHaveLength(1)
    expect(persistence.degraded).toBeFalsy()
    persistence.dispose()
  })
})
