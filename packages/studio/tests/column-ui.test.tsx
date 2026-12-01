// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CanvasShellRoot } from "@/components/studio/canvas/shell-root"
import { EndpointBuilder } from "@/components/studio/endpoint-builder"
import type { ShellView } from "@/components/studio/shell-view"
import { ShellViewProvider } from "@/components/studio/shell-view"
import type { EditorApi } from "@/components/studio/use-editor"
import { EditorProvider, useEditor } from "@/components/studio/use-editor"
import { useExportGuard } from "@/components/studio/use-issue-jump"
import { fromDefinition } from "@/core"

import { defined } from "./helpers"

const definition = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: [
    { name: "order_line", column: "Order-Line", type: "String" },
    { name: "status", type: "String" },
  ],
}

type User = ReturnType<typeof userEvent.setup>

function fileInput(): HTMLInputElement {
  return defined(document.querySelector<HTMLInputElement>('input[type="file"]'))
}

/** Imports `definition` and opens the Fields view. */
async function importAndOpenFields(user: User): Promise<void> {
  await user.upload(
    fileInput(),
    new File([JSON.stringify(definition)], "endpoint.json", {
      type: "application/json",
    })
  )
  await user.click(screen.getByRole("button", { name: "Fields" }))
}

/** The inline "Field name" input showing `name`. */
function nameInput(name: string): HTMLInputElement {
  const input = screen
    .getAllByLabelText("Field name")
    .find((node) => (node as HTMLInputElement).value === name)
  return defined(input) as HTMLInputElement
}

/** Renames the field called `from` to `to`, leaving the input focused. */
async function typeName(user: User, from: string, to: string): Promise<void> {
  const input = nameInput(from)
  await user.clear(input)
  await user.type(input, to)
}

function headerText(): string {
  return defined(
    screen.queryByText(/^(?:\d+ issues? blocking export|Valid for export)$/u)
  ).textContent as string
}

describe("Column name input and canvas hint", () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it("shows the column of an imported field on the canvas", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    expect(screen.getByText("column: Order-Line")).toBeDefined()
    expect(screen.queryByText("column: status")).toBeNull()
  })

  it("sets and clears a column through the properties panel", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await user.click(
      screen.getAllByRole("button", { name: "Select field" })[1] as HTMLElement
    )
    const panel = screen.getByRole("complementary", {
      name: "Field properties",
    })
    const column = within(panel).getByLabelText("Column name")
    expect((column as HTMLInputElement).placeholder).toBe("status")
    await user.type(column, "Status Code")
    expect(screen.getByText("column: Status Code")).toBeDefined()
    await user.clear(column)
    await user.tab()
    expect(screen.queryByText(/^column: Status/u)).toBeNull()
  })

  it("flags an invalid column inline", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await user.click(
      screen.getAllByRole("button", { name: "Select field" })[1] as HTMLElement
    )
    const panel = screen.getByRole("complementary", {
      name: "Field properties",
    })
    const column = within(panel).getByLabelText("Column name")
    await user.type(column, "__lakeql_total_records")
    expect(column.getAttribute("aria-invalid")).toBe("true")
    expect(within(panel).getByText(/Not __lakeql_total_records/u)).toBeDefined()
    expect(headerText()).toMatch(/issue/u)
  })
})

describe("column decision in the shell", () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it("shows the decision only after the name edit is committed", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    // Still typing: no notice and the header does not change per keystroke.
    expect(screen.queryByRole("group", { name: "Column decision" })).toBeNull()
    expect(headerText()).toBe("Valid for export")

    await user.tab()
    const notice = screen.getByRole("group", { name: "Column decision" })
    expect(
      within(notice).getByText(/data source column is "status"/u)
    ).toBeDefined()
    expect(headerText()).toBe("1 issue blocking export")
  })

  it("keeps the imported column with one undo step", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()

    await user.click(
      screen.getByRole("button", { name: 'Keep column "status"' })
    )
    expect(screen.queryByRole("group", { name: "Column decision" })).toBeNull()
    expect(headerText()).toBe("Valid for export")
    expect(screen.getByText("column: status")).toBeDefined()

    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(screen.getByRole("group", { name: "Column decision" })).toBeDefined()
    expect(screen.queryByText("column: status")).toBeNull()
  })

  it("uses the new name as column", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()

    await user.click(
      screen.getByRole("button", { name: 'Use "state" as column' })
    )
    expect(screen.queryByRole("group", { name: "Column decision" })).toBeNull()
    expect(headerText()).toBe("Valid for export")
    expect(screen.queryByText("column: status")).toBeNull()
    expect(screen.queryByText("column: state")).toBeNull()
    expect(screen.getByText("column: Order-Line")).toBeDefined()
  })

  it("resolves the decision by entering a column by hand", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()

    const panel = screen.getByRole("complementary", {
      name: "Field properties",
    })
    await user.type(within(panel).getByLabelText("Column name"), "State_Code")
    expect(screen.queryByRole("group", { name: "Column decision" })).toBeNull()
    expect(screen.getByText("column: State_Code")).toBeDefined()
  })

  it("lists the decision in Validations and jumps to its notice", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()

    await user.click(screen.getByRole("button", { name: "Validations" }))
    const entry = screen.getByRole("button", {
      name: /state.*data source column is "status"/u,
    })
    await user.click(entry)
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("group", { name: "Column decision" })
      )
    })
  })

  it("marks the field on the canvas while the decision is open", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    expect(
      screen.queryByRole("img", { name: "has validation issue" })
    ).toBeNull()
    await user.tab()
    expect(
      screen.getByRole("img", { name: "has validation issue" })
    ).toBeDefined()
  })
})

describe("Output view for a blocked state", () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it("shows a notice instead of JSON and disables copy and download", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()
    await user.click(screen.getByRole("button", { name: "Output" }))

    expect(
      screen.getByText(/JSON is generated for a valid definition only/u)
    ).toBeDefined()
    expect(document.querySelector("pre")).toBeNull()
    expect(
      (screen.getByRole("button", { name: "Copy JSON" }) as HTMLButtonElement)
        .disabled
    ).toBeTruthy()
    expect(
      (screen.getByRole("button", { name: "Download" }) as HTMLButtonElement)
        .disabled
    ).toBeTruthy()
  })

  it("shows the JSON again once the decision is settled", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    await importAndOpenFields(user)
    await typeName(user, "status", "state")
    await user.tab()
    await user.click(
      screen.getByRole("button", { name: 'Keep column "status"' })
    )
    await user.click(screen.getByRole("button", { name: "Output" }))

    const json = defined(document.querySelector("pre")?.textContent)
    expect(JSON.parse(json).fields).toStrictEqual([
      { name: "order_line", column: "Order-Line", type: "String" },
      { name: "state", column: "status", type: "String" },
    ])
    expect(
      (screen.getByRole("button", { name: "Copy JSON" }) as HTMLButtonElement)
        .disabled
    ).toBeFalsy()
  })
})

/** Mounts the editor providers around a probe exposing the guard. */
function mountProbe(): {
  editor: () => EditorApi
  guard: () => boolean
  view: () => ShellView
} {
  const probe: {
    editor?: EditorApi
    guard?: () => boolean
    view?: ShellView
  } = {}
  const Probe = () => {
    probe.editor = useEditor()
    return (
      <EditorProvider value={probe.editor}>
        <CanvasShellRoot>
          <ShellHost />
        </CanvasShellRoot>
      </EditorProvider>
    )
  }
  const ShellHost = () => {
    const [view, setView] = useState<ShellView>("output")
    probe.view = view
    return (
      <ShellViewProvider value={{ view, setView }}>
        <GuardProbe />
      </ShellViewProvider>
    )
  }
  const GuardProbe = () => {
    probe.guard = useExportGuard()
    return null
  }
  render(<Probe />)
  return {
    editor: () => defined(probe.editor),
    guard: () => defined(probe.guard)(),
    view: () => defined(probe.view),
  }
}

describe("export guard", () => {
  beforeEach(() => {
    window.localStorage.clear()
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
    cleanup()
  })

  it("lets a valid state through", () => {
    const harness = mountProbe()
    act(() => {
      harness.editor().replaceState(fromDefinition(definition as never), {
        commit: true,
      })
    })
    let allowed = false
    act(() => {
      allowed = harness.guard()
    })
    expect(allowed).toBeTruthy()
  })

  it("blocks an export while a rename is still pending and jumps to the field", () => {
    const harness = mountProbe()
    act(() => {
      harness.editor().replaceState(fromDefinition(definition as never), {
        commit: true,
      })
    })
    const status = defined(harness.editor().state.fields[1])
    act(() => {
      harness.editor().setEditingNameFieldId(status.id)
      harness.editor().renameField([1], "state")
    })
    // While typing, the shared view hides the decision and calls it valid.
    expect(harness.editor().validation.validForExport).toBeTruthy()
    expect(harness.editor().editingNameFieldId).toBe(status.id)

    let allowed = true
    act(() => {
      allowed = harness.guard()
    })
    // The guard flushed the edit, re-evaluated the live state and refused.
    expect(allowed).toBeFalsy()
    expect(harness.view()).toBe("fields")
    expect(harness.editor().selectedFieldId).toBe(status.id)
  })

  it("commits the pending edit before it refuses", () => {
    const harness = mountProbe()
    act(() => {
      harness.editor().replaceState(fromDefinition(definition as never), {
        commit: true,
      })
    })
    act(() => {
      harness.editor().renameField([1], "state")
    })
    act(() => {
      harness.guard()
    })
    // The rename is its own snapshot now: one undo reverts exactly it.
    act(() => {
      harness.editor().undo()
    })
    expect(defined(harness.editor().state.fields[1]).name).toBe("status")
  })
})
