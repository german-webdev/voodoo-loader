import { useEffect, useState } from "react";
import type { Popup } from "./useDesktop";
import type { DownloaderPageController } from "./useDownloaderPage";

export type DropInput = { file?: File; text?: string; error?: string; tab: number };
type Translate = (ru: string, en: string) => string;

export function links(text: string, t: Translate) {
  const values = text
    .split(/\r?\n/)
    .map((x) => x.trim())
    .filter((x) => x && !x.startsWith("#"));
  if (!values.length || values.some((x) => !/^(?:(?:https?|ftp):\/\/|magnet:\?)/i.test(x)))
    throw new Error(
      t(
        "Нужны ссылки HTTP(S), FTP или magnet, по одной в строке.",
        "Expected HTTP(S), FTP or magnet links, one per line.",
      ),
    );
  return values.join("\n");
}

function readDrop(data: DataTransfer, t: Translate): DropInput {
  const file = data.files[0];
  if (data.files.length > 1)
    return { tab: 2, error: t("Перетащите один файл за раз.", "Drop one file at a time.") };
  if (file) {
    if (/\.torrent$/i.test(file.name) || file.type === "application/x-bittorrent")
      return { file, tab: 2 };
    if (/\.txt$/i.test(file.name) || file.type === "text/plain") return { file, tab: 1 };
    return {
      tab: 2,
      error: t(
        "Поддерживаются файлы .torrent и списки ссылок .txt.",
        "Drop a .torrent or .txt link list.",
      ),
    };
  }
  try {
    const text = links(data.getData("text/uri-list") || data.getData("text/plain"), t);
    return { tab: text.includes("\n") ? 1 : 0, text };
  } catch (e) {
    return { tab: 0, error: (e as Error).message };
  }
}

export function useDownloadDrop(
  page: DownloaderPageController,
  popup: Popup | null,
  open: (input: DropInput) => void,
  t: Translate,
) {
  const [hover, setHover] = useState(false);
  const [input, setInput] = useState<DropInput>();
  useEffect(() => {
    if (popup !== "add") setInput(undefined);
  }, [popup]);
  useEffect(() => {
    function handle(e: DragEvent) {
      const data = e.dataTransfer;
      if (!data || data.types.includes("application/x-voodoo-row")) return;
      const external = data.types.some((x) => ["Files", "text/uri-list", "text/plain"].includes(x));
      if (!external) return;
      const blocked = !!page.dialogSettings || (!!popup && popup !== "add");
      e.preventDefault();
      e.stopPropagation();
      if (e.type === "drop") {
        setHover(false);
        if (blocked) return;
        const next = readDrop(data, t);
        if (next.error) {
          page.setActionError(next.error);
          return;
        }
        page.setActionError(null);
        if (next.tab === 0) {
          page.setUrlInput(next.text ?? "");
          page.setFileName("");
        }
        setInput(next);
        open(next);
      } else {
        data.dropEffect = blocked ? "none" : "copy";
        setHover(!blocked);
      }
    }
    function leave(e: DragEvent) {
      if (!e.relatedTarget) setHover(false);
    }
    function reset() {
      setHover(false);
    }
    window.addEventListener("dragover", handle, true);
    window.addEventListener("drop", handle, true);
    window.addEventListener("dragleave", leave, true);
    window.addEventListener("dragend", reset, true);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("dragover", handle, true);
      window.removeEventListener("drop", handle, true);
      window.removeEventListener("dragleave", leave, true);
      window.removeEventListener("dragend", reset, true);
      window.removeEventListener("blur", reset);
    };
  }, [page, open, popup, t]);
  return { hover, input, setInput };
}
