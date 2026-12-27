import { expect, test } from "@playwright/test";

test("opens A2, add dialog and language switch", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Все загрузки" })).toBeVisible();
  await page.getByRole("button", { name: "Добавить", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByPlaceholder("https://")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "RU", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Downloads", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Downloads", exact: true })).toBeVisible();
});
