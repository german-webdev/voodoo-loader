import { expect, test, type Locator, type Page } from "@playwright/test";

interface MockQueueItem {
  id: string;
  url: string;
  destination: string;
  fileName: string;
  status: "Queued" | "Downloading" | "Completed" | "Failed" | "Canceled";
  progress: number;
  speed: string;
  eta: string;
  totalSize: string;
  priority: "High" | "Medium" | "Low";
  selected: boolean;
}

interface MockSnapshot {
  isRunning: boolean;
  isPaused?: boolean;
  logs: { timestamp: string; level: string; message: string }[];
  items: MockQueueItem[];
}

function withTauriMocks() {
  const deepClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  const state: { snapshot: MockSnapshot } = {
    snapshot: {
      isRunning: false,
      logs: [
        {
          timestamp: "2026-03-30T01:00:00.000Z",
          level: "INFO",
          message: "Queue behavior mock is active.",
        },
      ],
      items: [
        {
          id: "item-1",
          url: "https://example.com/alpha.bin",
          destination: "C:\\Downloads\\VoodooLoader",
          fileName: "alpha.bin",
          status: "Queued",
          progress: 0,
          speed: "0 MB/s",
          eta: "--",
          totalSize: "1.0 GB",
          priority: "High",
          selected: false,
        },
        {
          id: "item-2",
          url: "https://example.com/beta.bin",
          destination: "C:\\Downloads\\VoodooLoader",
          fileName: "beta.bin",
          status: "Queued",
          progress: 0,
          speed: "0 MB/s",
          eta: "--",
          totalSize: "2.0 GB",
          priority: "Medium",
          selected: false,
        },
        {
          id: "item-3",
          url: "https://example.com/gamma.bin",
          destination: "C:\\Downloads\\VoodooLoader",
          fileName: "gamma.bin",
          status: "Queued",
          progress: 0,
          speed: "0 MB/s",
          eta: "--",
          totalSize: "3.0 GB",
          priority: "Low",
          selected: false,
        },
      ],
    },
  };

  const tauriInternals = {
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "queue_snapshot":
          return deepClone(state.snapshot);
        case "control_task": {
          const items = state.snapshot.items;
          if (args?.action === "limit") sessionStorage.setItem("limit", String(args.limit));
          const source = items.findIndex((item) => item.id === args?.id);
          const to = items.findIndex((item) => item.id === args?.targetId);
          if (args?.action === "start" && source >= 0) {
            items[source].status = "Downloading";
            state.snapshot.isPaused = false;
            state.snapshot.isRunning = true;
          }
          if (args?.action === "move" && source >= 0 && to >= 0) {
            items.splice(to, 0, items.splice(source, 1)[0]);
          }
          return deepClone(state.snapshot);
        }
        case "set_queue_item_selected": {
          const id = String(args?.id ?? "");
          const selected = Boolean(args?.selected);
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.id === id ? { ...item, selected } : item,
          );
          return deepClone(state.snapshot);
        }
        case "set_queue_item_priority": {
          const id = String(args?.id ?? "");
          const priority = String(args?.priority ?? "Medium") as MockQueueItem["priority"];
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.id === id ? { ...item, priority } : item,
          );
          return deepClone(state.snapshot);
        }
        case "set_all_queue_items_selected": {
          for (const item of state.snapshot.items) {
            if ((args?.ids as string[]).includes(item.id)) item.selected = !!args?.selected;
          }
          return deepClone(state.snapshot);
        }
        case "batch":
          if (args?.action === "remove")
            state.snapshot.items = state.snapshot.items.filter(
              (item) => !(args?.ids as string[]).includes(item.id),
            );
          return deepClone(state.snapshot);
        case "remove_selected_items":
          state.snapshot.items = state.snapshot.items.filter(
            (item) => !item.selected || !(args?.ids as string[]).includes(item.id),
          );
          return deepClone(state.snapshot);
        case "inspect_torrent":
          return {
            name: "folder",
            files: [
              ["a.bin", 524288],
              ["b.bin", 524288],
            ],
          };
        case "add_queue_item":
          sessionStorage.setItem("queued", JSON.stringify(args));
          state.snapshot.items.push({
            ...state.snapshot.items[0],
            id: "added",
            fileName: "new.bin",
            status: "Queued",
          });
          return deepClone(state.snapshot);
        case "start_queue":
          state.snapshot.isRunning = true;
          state.snapshot.isPaused = false;
          return deepClone(state.snapshot);
        case "pause_queue":
          state.snapshot.isRunning = false;
          state.snapshot.isPaused = true;
          return deepClone(state.snapshot);
        case "sort_queue":
        case "stop_queue":
        case "clear_logs":
        case "clear_queue":
        case "remove_queue_item":
        case "remove_failed_items":
        case "retry_selected_items":
        case "retry_failed_items":
        case "retry_queue_item":
          return deepClone(state.snapshot);
        case "plugin:event|listen":
          return 1;
        case "plugin:event|unlisten":
        case "plugin:event|emit":
        case "plugin:event|emit_to":
          return null;
        default:
          return null;
      }
    },
    transformCallback: (() => {
      let callbackId = 1;
      return () => {
        callbackId += 1;
        return callbackId;
      };
    })(),
    unregisterCallback: () => void 0,
    convertFileSrc: (filePath: string) => filePath,
  };

  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = tauriInternals;
  (
    window as unknown as { __TAURI_EVENT_PLUGIN_INTERNALS__: unknown }
  ).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener: () => void 0,
  };

  localStorage.clear();
}

async function pointerDragBy(page: Page, source: Locator, deltaX: number) {
  const sourceBox = await source.boundingBox();
  if (!sourceBox) {
    throw new Error("Could not calculate resize geometry.");
  }

  const startX = sourceBox.x + sourceBox.width / 2;
  const startY = sourceBox.y + sourceBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + deltaX, startY, { steps: 20 });
  await page.mouse.up();
}

async function headerWidth(locator: Locator): Promise<number> {
  return locator.evaluate((node) => node.getBoundingClientRect().width);
}

test.describe("queue grid behavior", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(withTauriMocks);
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Все загрузки", exact: true })).toBeVisible();
  });

  test("external drops preview torrents, lists and links before adding", async ({ page }) => {
    async function drop(name: string, content: string) {
      const dataTransfer = await page.evaluateHandle(
        ({ name, content }) => {
          const dt = new DataTransfer();
          if (name) dt.items.add(new File([content], name));
          else dt.setData("text/uri-list", content);
          return dt;
        },
        { name, content },
      );
      const area = page.locator(".a2").first();
      await area.dispatchEvent("dragover", { dataTransfer });
      await area.dispatchEvent("drop", { dataTransfer });
      await dataTransfer.dispose();
    }
    const modal = page.getByRole("dialog");
    await drop("Archive.TORRENT", "stub");
    await expect(modal.getByRole("checkbox", { name: /b\.bin/ })).toBeChecked();
    expect(await page.evaluate(() => sessionStorage.getItem("queued"))).toBeNull();
    await drop("downloads.txt", "https://example.com/a\nhttps://example.com/b");
    await expect(modal.locator("textarea")).toHaveValue(
      "https://example.com/a\nhttps://example.com/b",
    );
    await drop("", "magnet:?xt=urn:btih:" + "a".repeat(40));
    await expect(modal.getByPlaceholder("https://")).toHaveValue(/^magnet:/);
    await drop("wrong.exe", "stub");
    await expect(modal).toContainText("Поддерживаются файлы");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    await expect(modal.getByPlaceholder("https://")).toBeVisible();
    await expect(modal).not.toContainText("Поддерживаются файлы");
  });

  test("torrent import sends the selected one-based indices", async ({ page }) => {
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    const modal = page.getByRole("dialog");
    await modal.getByRole("button", { name: "Торрент" }).click();
    await modal.locator('input[type="file"]').setInputFiles({
      name: "multi.torrent",
      mimeType: "application/x-bittorrent",
      buffer: Buffer.from("stub"),
    });
    await modal.getByRole("button", { name: "Снять все" }).click();
    const queue = modal.getByRole("button", { name: "В очередь", exact: true });
    await expect(queue).toBeDisabled();
    await modal.getByRole("checkbox", { name: /b\.bin/ }).check();
    await queue.click();
    await expect(modal).not.toBeVisible();
    expect(
      await page.evaluate(() => JSON.parse(sessionStorage.getItem("queued") || "{}")),
    ).toMatchObject({ torrent: "c3R1Yg==", options: { selection: [2] } });
  });

  test("menu moves a waiting download one step or to either end", async ({ page }) => {
    const row = page.getByTestId("queue-row-item-2");
    const menu = page.locator("#pop");
    for (const [label, index] of [
      ["Выше", 0],
      ["Ниже", 1],
      ["В конец", 2],
      ["В начало", 0],
    ] as const) {
      await row.click({ button: "right" });
      await expect(menu.locator(".steps button")).toHaveText([
        "Выше",
        "В начало",
        "Ниже",
        "В конец",
      ]);
      await expect(menu.locator("button").last()).toHaveText("Свойства");
      await menu.getByRole("button", { name: label, exact: true }).click();
      await expect(page.locator(".row").nth(index)).toContainText("beta.bin");
    }
    await row.click({ button: "right" });
    await expect(menu.getByRole("button", { name: "Выше" })).toBeDisabled();
    await menu.getByRole("button", { name: "Свойства" }).click();
    await expect(page.locator("#inspector")).toContainText("beta.bin");
  });

  test("moves queued rows, preserves the selection and restores queue order", async ({ page }) => {
    const first = page.getByTestId("queue-row-item-1");
    const last = page.getByTestId("queue-row-item-3");
    await last.dragTo(first);
    await expect(page.locator(".row").first()).toContainText("gamma.bin");
    await page.getByRole("button", { name: "Свойства" }).click();
    await expect(page.locator("#inspector")).toContainText("gamma.bin");
    await page.keyboard.press("Alt+ArrowDown");
    await expect(page.locator(".row").nth(1)).toContainText("gamma.bin");
    await page.locator("#columns button").first().click();
    await expect(last).toHaveAttribute("draggable", "false");
    await page.getByRole("button", { name: "Порядок очереди" }).click();
    await expect(page.locator(".row").nth(1)).toContainText("gamma.bin");
    await last.click({ button: "right" });
    await page.locator("#pop").getByRole("button", { name: "В начало" }).click();
    await expect(page.locator(".row").first()).toContainText("gamma.bin");
  });

  test("download now targets one task even on global pause", async ({ page }) => {
    const toolbar = page.locator('[data-go="pauseAll"]');
    await toolbar.click();
    await toolbar.click();
    await expect(toolbar).toHaveText("Продолжить все");
    const row = page.getByTestId("queue-row-item-2");
    await expect(row.getByRole("button", { name: "Скачать сейчас" })).toBeEnabled();
    await row.click({ button: "right" });
    await page.locator("#pop").getByRole("button", { name: "Скачать сейчас" }).click();
    await expect(row.getByRole("button", { name: "Приостановить" })).toBeVisible();
    await expect(toolbar).toHaveText("Пауза для всех");
  });

  test("adding a task under global pause does not start the queue", async ({ page }) => {
    await page.getByRole("button", { name: "Запустить", exact: true }).click();
    await page.getByRole("button", { name: "Пауза для всех" }).click();
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    await page.getByPlaceholder("https://").fill("https://example.com/new.bin");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Очередь на паузе" })).toBeDisabled();
    await dialog.getByRole("button", { name: "В очередь" }).click();
    await expect(page.getByTestId("queue-row-added")).toBeVisible();
    await expect(page.getByRole("button", { name: "Продолжить все" })).toBeVisible();
  });

  test("advanced settings send the live limit to the queue", async ({ page }) => {
    await page.getByRole("button", { name: "Запустить", exact: true }).click();
    await page.getByTitle("Настройки", { exact: true }).click();
    await page.getByRole("button", { name: "Расширенные настройки" }).click();
    await page
      .locator("fieldset")
      .filter({ hasText: "Max simultaneous downloads" })
      .locator("input")
      .fill("4");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByLabel("Одновременно")).toHaveValue("4");
    expect(await page.evaluate(() => sessionStorage.getItem("limit"))).toBe("4");
  });

  test("filtered bulk operations preserve hidden checked tasks", async ({ page }) => {
    const search = page.getByPlaceholder("Поиск загрузок");
    const tools = page.getByTitle("Другие действия");
    await page.getByText("beta.bin", { exact: true }).click({ modifiers: ["Control"] });
    await search.fill("alpha");
    await tools.click();
    await page.getByText("Отметить / снять видимые").click();
    await expect(page.getByText("Открыть файл", { exact: false })).toBeDisabled();
    await page.getByRole("button", { name: "Убрать отмеченные" }).click();
    await expect(page.getByRole("dialog")).toContainText("(1)");
    await page.getByRole("button", { name: "Удалить только из списка", exact: true }).click();
    await search.clear();
    await expect(page.locator(".row")).toHaveCount(2);
    await expect(page.getByText("beta.bin", { exact: true })).toBeVisible();
    await tools.click();
    await expect(page.getByText("Отметить / снять видимые")).toContainText("1 / 2");
  });

  test("resizes status column and respects min/max clamp", async ({ page }) => {
    const statusHead = page.getByTestId("queue-head-status");
    const statusHandle = page.getByTestId("queue-resize-status");

    const initialWidth = await headerWidth(statusHead);

    await pointerDragBy(page, statusHandle, 160);
    const expandedWidth = await headerWidth(statusHead);
    expect(expandedWidth).toBeGreaterThan(initialWidth);

    await pointerDragBy(page, statusHandle, 2600);
    const maxWidth = await headerWidth(statusHead);
    expect(maxWidth).toBeLessThanOrEqual(270);

    await pointerDragBy(page, statusHandle, -2600);
    const minWidth = await headerWidth(statusHead);
    expect(minWidth).toBeGreaterThanOrEqual(90);
  });

  test("keeps header fixed while page scrolls", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 520 });

    const header = page.locator("header");
    await expect(header).toBeVisible();

    const initialTop = await header.evaluate((node) => node.getBoundingClientRect().top);
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(150);
    const afterScrollTop = await header.evaluate((node) => node.getBoundingClientRect().top);

    expect(afterScrollTop).toBeGreaterThanOrEqual(-1);
    expect(afterScrollTop).toBeLessThanOrEqual(1);
    expect(afterScrollTop).toBeLessThanOrEqual(initialTop);
  });
});
