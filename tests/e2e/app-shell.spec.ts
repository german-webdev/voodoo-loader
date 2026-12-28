import { expect, test } from "@playwright/test";

test("beta downloads are opt-in, persistent and reversible", async ({ page }) => {
  const release = (v: string) => ({
    tag_name: "v" + v,
    draft: false,
    prerelease: v.includes("-"),
    assets: ["-windows-x64-setup.exe", "-ubuntu-x64.deb"]
      .map((suffix) => ({
        name: "VoodooLoader-" + v + suffix,
        state: "uploaded",
        size: 123,
      }))
      .concat(
        ["SHA256SUMS.txt", "SHA256SUMS.txt.sig"].map((name) => ({
          name,
          state: "uploaded",
          size: 64,
        })),
      ),
  });
  await page.route("https://api.github.com/repos/german-webdev/voodoo-loader/releases**", (route) =>
    route.fulfill({
      json: route.request().url().endsWith("/latest")
        ? release("1.0.0")
        : [release("1.1.0-beta.2")],
    }),
  );
  await page.addInitScript(() => {
    Object.defineProperty(window, "isTauri", { value: true });
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        invoke: async (cmd: string, args?: { tag: string; beta: boolean }) => {
          if (cmd === "install_update") {
            sessionStorage.setItem("update", JSON.stringify([args?.tag, args?.beta]));
            await new Promise((resolve) => setTimeout(resolve, 700));
            throw "signature";
          }
          if (cmd.includes("opener")) sessionStorage.setItem("opened", "yes");
          return cmd === "disks" ? [] : null;
        },
        transformCallback: () => 1,
      },
    });
  });
  await page.goto("/");
  const bell = page.getByTitle("Обновления");
  await expect(bell).toHaveClass(/has-update/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await bell.click();
  const toggle = page.getByRole("switch");
  await expect(toggle).not.toBeChecked();
  await expect(page.getByText("Доступна версия v1.0.0")).toBeVisible();
  await toggle.click();
  await expect(page.getByText("Доступна версия v1.1.0-beta.2")).toBeVisible();
  await page.reload();
  await expect(bell).toHaveAttribute("aria-label", "Доступна версия v1.1.0-beta.2");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await bell.click();
  await expect(toggle).toBeChecked();
  const button = page.getByRole("button", { name: "Обновить", exact: true });
  await button.click();
  await expect(toggle).toBeDisabled();
  await expect(page.locator("progress")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Подпись выпуска не подтверждена");
  expect(await page.evaluate(() => sessionStorage.getItem("update"))).toBe(
    JSON.stringify(["v1.1.0-beta.2", true]),
  );
  await toggle.click();
  await expect(page.getByText("Доступна версия v1.0.0")).toBeVisible();
  await button.click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("update"))).toBe(
    JSON.stringify(["v1.0.0", false]),
  );
  expect(await page.evaluate(() => sessionStorage.getItem("opened"))).toBeNull();
});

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
