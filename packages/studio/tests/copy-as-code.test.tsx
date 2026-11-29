// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"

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

describe("copy as code", () => {
  afterEach(() => cleanup())

  it("names the CLI export command next to the import action", () => {
    render(<EndpointBuilder />)

    expect(screen.getByText(/lakeql-cli export/u)).toBeDefined()
    const importButton = screen.getByRole("button", { name: "Import" })
    expect(importButton.getAttribute("aria-describedby")).toBeTruthy()
  })

  it("copies defineEndpoint source for a valid state", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    const writeText = vi.spyOn(navigator.clipboard, "writeText")
    await user.upload(
      fileInput(),
      new File([JSON.stringify(validDefinition)], "endpoint.json", {
        type: "application/json",
      })
    )

    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Copy as code",
          }) as HTMLButtonElement
        ).disabled
      ).toBeFalsy()
    })
    await user.click(screen.getByRole("button", { name: "Copy as code" }))

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledOnce()
    })
    expect(defined(writeText.mock.calls[0])[0]).toContain(
      "export default defineEndpoint("
    )
    writeText.mockRestore()
  })

  it("is blocked for an invalid state", async () => {
    const user = userEvent.setup()
    render(<EndpointBuilder />)
    const tableName = screen.getByLabelText("Table name") as HTMLInputElement
    await user.clear(tableName)
    await user.type(tableName, "1bad")

    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Copy as code",
          }) as HTMLButtonElement
        ).disabled
      ).toBeTruthy()
    })
  })
})
