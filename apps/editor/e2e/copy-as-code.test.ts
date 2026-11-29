// This is a Playwright suite, not a Vitest one: `test`/`expect` come from
// `@playwright/test`, so the Vitest-globals rule does not apply. It runs only
// under Playwright's `test:e2e` script in the desktop `chromium` project.
// oxlint-disable vitest/prefer-importing-vitest-globals
import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"
import { expect, test } from "@playwright/test"

/**
 * End-to-end coverage of "Copy as code" and the export gate for a partition
 * segment that names an `Object` field: the valid state copies
 * `defineEndpoint` source, and the Object partition blocks both actions.
 */
async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .disableRules(["color-contrast"])
    .analyze()
  expect(results.violations).toEqual([])
}

function definition(partitioning: string) {
  return {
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
      partitioning,
    },
  }
}

async function importDefinition(page: Page, value: unknown): Promise<void> {
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "endpoint.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(value)),
    })
}

test("copies defineEndpoint source for a valid state", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  await page.goto("/")
  await expect(
    page.getByText("lakeql-cli export", { exact: false })
  ).toBeVisible()

  await importDefinition(page, definition("order_id"))
  await expect(page.getByRole("button", { name: "Copy as code" })).toBeEnabled()
  await page.getByRole("button", { name: "Copy as code" }).click()

  const copied = await page.evaluate(() => navigator.clipboard.readText())
  expect(copied).toContain("export default defineEndpoint(")
  await expectNoAxeViolations(page)
})

test("blocks export and copy as code for a partition on an Object field", async ({
  page,
}) => {
  await page.goto("/")

  await importDefinition(page, definition("address"))

  await expect(page.getByRole("button", { name: "Export" })).toBeDisabled()
  await expect(
    page.getByRole("button", { name: "Copy as code" })
  ).toBeDisabled()
  await expectNoAxeViolations(page)
})
