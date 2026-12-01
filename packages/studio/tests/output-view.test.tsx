// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { EndpointBuilder } from "@/components/studio/endpoint-builder"

import { defined } from "./helpers"

const validDefinition = {
  version: "2.0",
  tableName: "order_line_items",
  catalog: "hive",
  schema: "analytics_sales",
  fields: [{ name: "order_id", type: "String" }],
}

function fileInput(): HTMLInputElement {
  return defined(document.querySelector<HTMLInputElement>('input[type="file"]'))
}

/** Selects an entry of the Output view's format navigation. */
async function selectFormat(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp
): Promise<void> {
  const nav = screen.getByRole("navigation", { name: "Output formats" })
  const entry = [...nav.querySelectorAll("button")].find((button) =>
    name.test(button.textContent ?? "")
  )
  await user.click(defined(entry))
}

describe("output view", () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => cleanup())

  it("opens from the header Export button with JSON selected", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)

    await user.click(screen.getByRole("button", { name: "Export" }))

    expect(window.location.hash).toBe("#output")
    expect(screen.getByRole("heading", { name: "JSON" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Copy JSON" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Download" })).toBeDefined()
    // The copy-as-code action and the CLI hint left the header.
    expect(screen.queryByRole("button", { name: "Copy as code" })).toBeNull()
  })

  it("copies defineEndpoint source and names the CLI export command", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    const writeText = vi.spyOn(navigator.clipboard, "writeText")
    await user.upload(
      fileInput(),
      new File([JSON.stringify(validDefinition)], "endpoint.json", {
        type: "application/json",
      })
    )

    await user.click(screen.getByRole("button", { name: "Export" }))
    await selectFormat(user, /^TypeScript/u)

    expect(screen.getByRole("heading", { name: "TypeScript" })).toBeDefined()
    expect(screen.getByText(/lakeql-cli export/u)).toBeDefined()
    expect(document.querySelector("pre")?.textContent).toContain(
      "export default defineEndpoint("
    )

    await user.click(screen.getByRole("button", { name: "Copy TypeScript" }))
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledOnce()
    })
    expect(defined(writeText.mock.calls[0])[0]).toContain(
      "export default defineEndpoint("
    )
    writeText.mockRestore()
  })

  it("shows no JSON preview for an invalid state and disables copy and download", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    const tableName = screen.getByLabelText("Table name") as HTMLInputElement
    await user.clear(tableName)
    await user.type(tableName, "1bad")
    await user.click(screen.getByRole("button", { name: "Export" }))

    expect(
      screen.getByText(/JSON is generated for a valid definition only/u)
    ).toBeDefined()
    expect(screen.queryByText(/shown for reference/u)).toBeNull()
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

  it("blocks the download and the TypeScript output for an invalid state", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    const tableName = screen.getByLabelText("Table name") as HTMLInputElement
    await user.clear(tableName)
    await user.type(tableName, "1bad")

    await user.click(screen.getByRole("button", { name: "Export" }))
    expect(
      (screen.getByRole("button", { name: "Download" }) as HTMLButtonElement)
        .disabled
    ).toBeTruthy()

    await selectFormat(user, /^TypeScript/u)
    expect(
      (
        screen.getByRole("button", {
          name: "Copy TypeScript",
        }) as HTMLButtonElement
      ).disabled
    ).toBeTruthy()
    expect(
      screen.getByText(/generated for a valid definition only/u)
    ).toBeDefined()
    expect(document.querySelector("pre")).toBeNull()
  })

  it("keeps the selected format when leaving the view and coming back", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)

    await user.click(screen.getByRole("button", { name: "Output" }))
    await selectFormat(user, /^TypeScript/u)
    await user.click(screen.getByRole("button", { name: "Fields" }))
    await user.click(screen.getByRole("button", { name: "Output" }))

    expect(screen.getByRole("heading", { name: "TypeScript" })).toBeDefined()
  })
})
