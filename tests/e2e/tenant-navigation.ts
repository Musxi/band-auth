import { expect, type Page } from "@playwright/test";

export async function closeSiteAndReload(page: Page) {
  const sheet = page.locator('[data-slot="sheet-content"]');
  await sheet.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  const response = await page.reload();
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "租户与站点", level: 1, exact: true })).toBeVisible();
}
