// This is a Playwright suite, not a Vitest one: `test`/`expect` come from
// `@playwright/test`, so the Vitest-globals rule does not apply. It runs only
// under Playwright's `test:e2e` script in the desktop `chromium` project.
// oxlint-disable vitest/prefer-importing-vitest-globals
import AxeBuilder from "@axe-core/playwright"
import type { Page } from "@playwright/test"
import { expect, test } from "@playwright/test"

/**
 * End-to-end coverage of the column name: the canvas hint, the column decision
 * of a renamed imported field (hidden while the name is typed, shown after the
 * edit commits, settled with one action), the Output view for a blocked state,
 * and an axe audit of each state.
 */
async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .disableRules(["color-contrast"])
    .analyze()
  expect(results.violations).toEqual([])
}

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

async function importAndOpenFields(page: Page): Promise<void> {
  await page.goto("/")
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({
      name: "endpoint.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(definition)),
    })
  await page.getByRole("button", { name: "Fields" }).click()
}

/** Renames `status` to `state` and leaves the name input focused. */
async function typeNewName(page: Page): Promise<void> {
  const input = page.getByLabel("Field name").nth(1)
  await input.fill("state")
}

test("shows the column on the canvas and in the column input", async ({
  page,
}) => {
  await importAndOpenFields(page)
  await expect(page.getByText("column: Order-Line")).toBeVisible()

  await page.getByRole("button", { name: "Select field" }).nth(1).click()
  const panel = page.getByRole("complementary", { name: "Field properties" })
  await panel.getByLabel("Column name").fill("Status Code")
  await expect(page.getByText("column: Status Code")).toBeVisible()
  await expectNoAxeViolations(page)
})

test("shows the column decision after the rename is committed", async ({
  page,
}) => {
  await importAndOpenFields(page)
  await typeNewName(page)

  // While the name is typed the header and the panel stay as they were.
  await expect(
    page.getByText("Valid for export", { exact: true })
  ).toBeVisible()
  await expect(
    page.getByRole("group", { name: "Column decision" })
  ).toHaveCount(0)

  await page.keyboard.press("Tab")
  const notice = page.getByRole("group", { name: "Column decision" })
  await expect(notice).toBeVisible()
  await expect(page.getByText("1 issue blocking export")).toBeVisible()
  await expectNoAxeViolations(page)

  await page.getByRole("button", { name: 'Keep column "status"' }).click()
  await expect(notice).toHaveCount(0)
  await expect(
    page.getByText("Valid for export", { exact: true })
  ).toBeVisible()
  await expect(page.getByText("column: status")).toBeVisible()
  await expectNoAxeViolations(page)
})

test("jumps from Validations to the decision notice", async ({ page }) => {
  await importAndOpenFields(page)
  await typeNewName(page)
  await page.keyboard.press("Tab")

  await page.getByRole("button", { name: "Validations" }).click()
  await page
    .getByRole("button", { name: /data source column is "status"/u })
    .click()

  const notice = page.getByRole("group", { name: "Column decision" })
  await expect(notice).toBeFocused()
  await expectNoAxeViolations(page)
})

test("shows a notice instead of JSON while the decision is open", async ({
  page,
}) => {
  await importAndOpenFields(page)
  await typeNewName(page)
  await page.keyboard.press("Tab")
  await page.getByRole("button", { name: "Output" }).click()

  await expect(
    page.getByText("JSON is generated for a valid definition only", {
      exact: false,
    })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Download" })).toBeDisabled()
  await expect(page.getByRole("button", { name: "Copy JSON" })).toBeDisabled()
  await expect(page.locator("pre")).toHaveCount(0)
  await expectNoAxeViolations(page)
})
