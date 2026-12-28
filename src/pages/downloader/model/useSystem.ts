import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Popup } from "./useDesktop";
import type { DownloaderPageController } from "./useDownloaderPage";
type Preferences = { auto: boolean; hide: boolean; tray: boolean };
type Volume = [string, number, number];

export function useSystem(
  popup: Popup | null,
  show: Dispatch<SetStateAction<Popup | null>>,
  tab: (v: number) => void,
  page: DownloaderPageController,
) {
  const [prefs, setPrefs] = useState<Preferences>();
  const current = useRef(page);
  useEffect(() => {
    current.current = page;
  }, [page]);
  const settings = popup === "settings" || !!page.dialogSettings;
  useEffect(() => {
    if (!isTauri()) return;
    const handlers = [
      listen<Preferences>("desktop-prefs", (e) => setPrefs(e.payload)),
      listen<string>("desktop-error", (e) => current.current.setActionError(e.payload)),
      listen<string>("desktop-action", ({ payload }) => {
        if (payload === "add") {
          current.current.closeSettingsDialog();
          tab(0);
          show("add");
        }
        if (payload === "settings") {
          if (current.current.dialogSettings) current.current.closeSettingsDialog();
          else show((p) => (p === "settings" ? null : "settings"));
        }
      }),
    ];
    return () => {
      handlers.forEach((h) => void h.then((stop) => stop()));
    };
  }, [show, tab]);
  useEffect(() => {
    if (isTauri())
      void invoke<Preferences>("preferences", { settings })
        .then(setPrefs)
        .catch((e) => current.current.setActionError(String(e)));
  }, [settings]);
  return {
    prefs,
    change: (change: Partial<Preferences>) =>
      void invoke<Preferences>("preferences", change)
        .then(setPrefs)
        .catch((e) => page.setActionError(String(e))),
  };
}
export function useVolumes(paths: string[]) {
  const key = JSON.stringify([...new Set(paths)]);
  const [volumes, set] = useState<Volume[]>([]);
  useEffect(() => {
    let active = true;
    const update = () =>
      void invoke<Volume[]>("disks", { paths: JSON.parse(key) })
        .then((v) => {
          if (active) set(v ?? []);
        })
        .catch(() => {
          if (active) set([]);
        });
    const start = setTimeout(update, 200);
    const timer = setInterval(update, 15000);
    return () => {
      active = false;
      clearTimeout(start);
      clearInterval(timer);
    };
  }, [key]);
  return volumes;
}
export function pick() {
  return invoke<string | null>("pick_folder");
}
export function previewFiles(ids: string[]) {
  return invoke<string[]>("preview_files", { ids });
}
export function size(bytes: number) {
  const i = Math.max(0, Math.min(4, Math.floor(Math.log(Math.max(1, bytes)) / Math.log(1024))));
  return (bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1) + " " + ["B", "KB", "MB", "GB", "TB"][i];
}
