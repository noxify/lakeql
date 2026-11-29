// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { useEffect } from "react"
import { afterEach, describe, expect, it } from "vitest"

import { MutationConfigForm } from "@/components/studio/mutation-config-form"
import type { EditorApi } from "@/components/studio/use-editor"
import { EditorProvider, useEditor } from "@/components/studio/use-editor"
import { evaluate } from "@/core"
import { exportToJson, importFromText } from "@/core/io"

import { defined, expectErr, expectOk } from "./helpers"

/** An endpoint partitioned by an `Object` field, as an import would deliver it. */
const importedJson = JSON.stringify({
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: [
    { name: "order_id", type: "String" },
    {
      name: "address",
      type: "Object",
      fields: [{ name: "street", type: "String" }],
    },
  ],
  mutation: {
    loadStrategy: "append",
    basePath: "order_line_items",
    partitioning: "address/order_id",
  },
})

/** Renders the mutation form under a live editor and exposes its API. */
function renderForm(): { get: () => EditorApi } {
  const bag: { editor: EditorApi | null } = { editor: null }
  const Wrapper = (): ReactNode => {
    const editor = useEditor()
    useEffect(() => {
      bag.editor = editor
    })
    return (
      <EditorProvider value={editor}>
        <MutationConfigForm />
      </EditorProvider>
    )
  }
  render(<Wrapper />)
  return { get: () => defined(bag.editor) }
}

describe("a partition segment naming an Object field", () => {
  afterEach(cleanup)

  it("is kept on import, flagged, and blocks export", () => {
    const imported = expectOk(importFromText(importedJson))
    expect(evaluate(imported.state).validForExport).toBeFalsy()
    expect(expectErr(exportToJson(imported.state)).errors).toStrictEqual([
      'Partition field "address" is an Object field and cannot be a partition source',
    ])
  })

  it("shows in the picker, can be removed, and export works again", async () => {
    const user = userEvent.setup()
    const harness = renderForm()
    act(() => {
      harness.get().replaceState(expectOk(importFromText(importedJson)).state, {
        commit: true,
      })
    })
    expect(screen.getByText(/"address" is an Object field/u)).toBeDefined()

    await user.click(screen.getByRole("button", { name: "Remove address" }))
    expect(evaluate(harness.get().state).validForExport).toBeTruthy()
    expect(exportToJson(harness.get().state).ok).toBeTruthy()
  })
})
