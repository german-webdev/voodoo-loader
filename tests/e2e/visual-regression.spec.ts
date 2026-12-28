import { expect, test, type Locator, type Page } from "@playwright/test";

const screenshotOptions = process.env.CI
  ? ({
      animations: "disabled",
      caret: "hide",
      scale: "css",
      maxDiffPixelRatio: 0.02,
    } as const)
  : ({
      animations: "disabled",
      caret: "hide",
      scale: "css",
    } as const);

function withTauriMocks() {
  const deepClone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

  interface MockQueueItem {
    id: string;
    url: string;
    destination: string;
    fileName: string;
    info?: Record<string, unknown>;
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
    logs: { timestamp: string; level: string; message: string }[];
    items: MockQueueItem[];
  }

  let idCounter = 10;

  const initialSnapshot: MockSnapshot = {
    isRunning: true,
    logs: [
      {
        timestamp: "2026-03-29T18:00:00.000Z",
        level: "INFO",
        message: "UI visual baseline mock is active.",
      },
    ],
    items: [
      ...[
        "Blender Studio — Spring",
        "Fedora-Workstation-Live.iso",
        "Inter Variable.zip",
        "Big Buck Bunny.mp4",
        "Inkscape-1.4.2-x64.exe",
        "Krita.appimage",
        "VLC-3.0.21-win64.exe",
        "Godot_v4.4_win64.zip",
      ].map(
        (fileName, i): MockQueueItem => ({
          fileName,
          id: "item-" + (i + 1),
          info:
            i < 2
              ? {
                  phase: "transfer",
                  connections: 16,
                  peers: 34,
                  seeds: 12,
                  upload: "1.8 MB/s",
                  uploaded: "842 MB",
                  downloaded: 8500000000,
                  lastChange: 0,
                  files: [fileName],
                  trackers: [],
                  sources: [],
                }
              : undefined,
          status: i < 2 ? "Downloading" : i < 5 ? "Queued" : "Completed",
          totalSize: ["12.4 GB", "2.1 GB", "31 MB", "870 MB", "96 MB", "317 MB", "43 MB", "102 MB"][
            i
          ],
          progress: i === 0 ? 68 : i === 1 ? 41 : i < 5 ? 0 : 100,
          speed: i === 0 ? "18.4 MB/s" : i === 1 ? "6.2 MB/s" : "0 MB/s",
          eta: i < 2 ? "03:41" : "--",
          url: i ? "https://example.org/file" : "magnet:?xt=demo",
          destination: "D:\\Downloads",
          selected: i === 2,
          priority: "Medium",
        }),
      ),
      {
        id: "item-failed-1",
        url: "https://example.com/models/failed.ckpt",
        destination: "C:\\Downloads\\VoodooLoader",
        fileName: "failed-model.ckpt",
        status: "Failed",
        progress: 52,
        speed: "0 MB/s",
        eta: "--",
        totalSize: "2.1 GB",
        priority: "High",
        selected: false,
      },
      {
        id: "item-completed-1",
        url: "https://example.com/models/completed.safetensors",
        destination: "C:\\Downloads\\VoodooLoader",
        fileName: "completed-model.safetensors",
        status: "Completed",
        progress: 100,
        speed: "0 MB/s",
        eta: "--",
        totalSize: "4.7 GB",
        priority: "Medium",
        selected: false,
      },
    ],
  };

  const state = {
    snapshot: deepClone(initialSnapshot),
  };

  const tauriInternals = {
    invoke: async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case "control_task":
          sessionStorage.setItem("queueCommand", JSON.stringify([args?.action, args?.id]));
          return deepClone(state.snapshot);
        case "disks":
          return [["D:", 137438953472, 549755813888]];
        case "queue_snapshot":
          return deepClone(state.snapshot);
        case "add_queue_item": {
          const url = String(args?.url ?? "https://example.com/file.bin");
          const destination = String(args?.destination ?? "C:\\Downloads\\VoodooLoader");
          const fileNameRaw = args?.fileName ? String(args.fileName) : null;
          idCounter += 1;
          state.snapshot.items.unshift({
            id: `item-${idCounter}`,
            url,
            destination,
            fileName: fileNameRaw || `file-${idCounter}.bin`,
            status: "Queued",
            progress: 0,
            speed: "0 MB/s",
            eta: "--",
            totalSize: "unknown",
            priority: "Medium",
            selected: false,
          });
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
        case "set_all_queue_items_selected": {
          const selected = Boolean(args?.selected);
          state.snapshot.items = state.snapshot.items.map((item) => ({ ...item, selected }));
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
        case "set_selected_items_priority": {
          const priority = String(args?.priority ?? "Medium") as MockQueueItem["priority"];
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.selected ? { ...item, priority } : item,
          );
          return deepClone(state.snapshot);
        }
        case "remove_queue_item": {
          const id = String(args?.id ?? "");
          state.snapshot.items = state.snapshot.items.filter((item) => item.id !== id);
          return deepClone(state.snapshot);
        }
        case "remove_selected_items":
          state.snapshot.items = state.snapshot.items.filter((item) => !item.selected);
          return deepClone(state.snapshot);
        case "remove_failed_items":
          state.snapshot.items = state.snapshot.items.filter(
            (item) => item.status !== "Failed" && item.status !== "Canceled",
          );
          return deepClone(state.snapshot);
        case "retry_queue_item": {
          const id = String(args?.id ?? "");
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.id === id
              ? { ...item, status: "Queued", progress: 0, speed: "0 MB/s", eta: "--" }
              : item,
          );
          return deepClone(state.snapshot);
        }
        case "retry_failed_items":
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.status === "Failed" || item.status === "Canceled"
              ? { ...item, status: "Queued", progress: 0, speed: "0 MB/s", eta: "--" }
              : item,
          );
          return deepClone(state.snapshot);
        case "retry_selected_items":
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.selected ? { ...item, status: "Queued", progress: 0, speed: "0 MB/s" } : item,
          );
          return deepClone(state.snapshot);
        case "sort_queue":
          return deepClone(state.snapshot);
        case "reorder_queue_item":
          return deepClone(state.snapshot);
        case "start_queue":
          state.snapshot.isRunning = true;
          return deepClone(state.snapshot);
        case "pause_queue":
          state.snapshot.isRunning = false;
          return deepClone(state.snapshot);
        case "stop_queue":
          state.snapshot.isRunning = false;
          state.snapshot.items = state.snapshot.items.map((item) =>
            item.status === "Queued" || item.status === "Downloading"
              ? { ...item, status: "Canceled", speed: "0 MB/s", eta: "--" }
              : item,
          );
          return deepClone(state.snapshot);
        case "batch":
        case "clear_queue":
          state.snapshot.items = [];
          return deepClone(state.snapshot);
        case "clear_logs":
          state.snapshot.logs = [];
          return deepClone(state.snapshot);
        case "build_preview_command":
          return `aria2c "${String(args?.input ? ((args.input as { url?: string }).url ?? "") : "")}"`;
        case "pick_folder":
          return "C:\\Downloads\\VoodooLoader";
        case "pick_file":
          return "C:\\Tools\\aria2\\aria2c.exe";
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

interface LayoutStabilityResult {
  stable: boolean;
  size: string;
  stableFrames: number;
  attempts: number;
}

async function waitForStableLayout(locator: Locator): Promise<LayoutStabilityResult> {
  return locator.evaluate(async (element) => {
    const readSize = () => {
      const box = element.getBoundingClientRect();
      return `${Math.round(box.width)}x${Math.round(box.height)}`;
    };

    let previous = readSize();
    let stableFrames = 0;
    let attempts = 0;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      attempts = attempt + 1;
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      const current = readSize();
      if (current === previous) {
        stableFrames += 1;
        if (stableFrames >= 4) {
          return { stable: true, size: current, stableFrames, attempts };
        }
      } else {
        stableFrames = 0;
        previous = current;
      }
    }

    return { stable: false, size: previous, stableFrames, attempts };
  });
}

async function snapshot(locator: Locator, name: string, options?: { settle?: boolean }) {
  if (options?.settle) {
    await expect(locator).toBeVisible();
    const stability = await waitForStableLayout(locator);
    expect(
      stability.stable,
      `Layout did not stabilize for ${name}; size=${stability.size}, stableFrames=${stability.stableFrames}, attempts=${stability.attempts}`,
    ).toBeTruthy();
    await locator.page().waitForTimeout(120);
  }
  await expect(locator).toHaveScreenshot(name, screenshotOptions);
}

async function waitForVisualAssets(page: Page) {
  await page.waitForFunction(() => document.fonts.status === "loaded");
  await page.waitForFunction(() =>
    Array.from(document.images).every(
      (img) => img.complete && (img.naturalWidth > 0 || img.currentSrc === ""),
    ),
  );
}

test.describe("A2 desktop", () => {
  test.use({ viewport: { width: 1160, height: 760 } });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(withTauriMocks);
    await page.goto("/");
    await expect(page.getByTestId("queue-row-item-1")).toBeVisible();
    await waitForVisualAssets(page);
  });
  test("queue, open inspector and compact layout", async ({ page }) => {
    await expect(page.locator(".capacity").first()).toBeVisible();
    await snapshot(page.locator(".a2"), "a2-queue.png", { settle: true });
    await page.getByRole("button", { name: "Свойства" }).click();
    await snapshot(page.locator(".a2"), "a2-properties.png", { settle: true });
    await page.setViewportSize({ width: 980, height: 680 });
    await snapshot(page.locator(".a2"), "a2-compact.png", { settle: true });
  });
  test("row menu, add, language and settings", async ({ page }) => {
    await page.getByTestId("queue-row-item-1").click({ button: "right" });
    const menu = page.locator("#pop");
    await expect(menu.locator("button")).toHaveText([
      "Выше",
      "В начало",
      "Ниже",
      "В конец",
      "Приостановить",
      "Отметить",
      "Удалить…",
      "Свойства",
    ]);
    await expect(menu.getByRole("button", { name: "В конец" })).toBeEnabled();
    await snapshot(menu, "a2-menu.png");
    await menu.getByRole("button", { name: "В конец" }).click();
    expect(await page.evaluate(() => sessionStorage.getItem("queueCommand"))).toBe(
      JSON.stringify(["defer", "item-1"]),
    );
    await page.getByRole("button", { name: "Добавить", exact: true }).click();
    await snapshot(page.getByRole("dialog"), "a2-add.png");
    await page.getByRole("button", { name: "Список" }).click();
    await snapshot(page.getByRole("dialog"), "a2-list.png");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "RU", exact: true }).click();
    await page.getByTitle("Settings", { exact: true }).click();
    await snapshot(page.getByRole("dialog"), "a2-settings-en.png");
    await page.getByRole("button", { name: "Advanced settings" }).click();
    await snapshot(page.locator("fieldset").first(), "a2-advanced.png");
  });
  test("empty queue", async ({ page }) => {
    await page.getByTitle("Другие действия").click();
    await page.getByRole("button", { name: "Очистить очередь" }).click();
    await page.getByRole("button", { name: "Удалить только из списка", exact: true }).click();
    await expect(page.getByText("Очередь пуста")).toBeVisible();
    await expect(page.locator(".capacity").first()).toBeVisible();
    await snapshot(page.locator(".a2"), "a2-empty.png", { settle: true });
  });
});
