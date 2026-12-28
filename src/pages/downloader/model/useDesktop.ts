import { useDownloadDrop } from "./useDownloadDrop";
import { useSystem } from "./useSystem";
import { useCallback, useState } from "react";
import type { QueueItem } from "../../../entities/queue/model/types";
import { parseSizeToMb } from "../../../shared/lib/numbers";
import { useDownloaderPage } from "./useDownloaderPage";
import { useUpdates } from "./useUpdates";
export const filters = [
  "all",
  "down",
  "clock",
  "pause",
  "up",
  "done",
  "error",
  "peers",
  "link",
] as const;
export type Filter = (typeof filters)[number];
export type Row = QueueItem & { kind: Filter; rank: number; torrent: boolean };
export type Popup =
  | "add"
  | "confirm"
  | "logs"
  | "settings"
  | "updates"
  | "tools"
  | "preview"
  | "clear"
  | "repeat"
  | "remove"
  | "about";
export function useDesktop() {
  const page = useDownloaderPage();
  const { snapshot, settings } = page;
  const t = useCallback(
    (ru: string, en: string) => (settings.language === "ru" ? ru : en),
    [settings.language],
  );
  const [filter, setFilter] = useState<Filter>("all"),
    [query, setQuery] = useState(""),
    [sort, setSort] = useState(0);
  const [panel, setPanel] = useState(false),
    [slim, setSlim] = useState(false);
  const [focus, setFocus] = useState(""),
    [popup, show] = useState<Popup | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [swap, setSwap] = useState<{ item: Row; other: Row } | null>(null);
  const [tab, setTab] = useState(0);
  const [targets, setTargets] = useState<Row[]>([]);
  function confirmFiles(action: "remove" | "repeat", chosen: Row[]) {
    setTargets(chosen);
    show(action);
  }
  const drop = useDownloadDrop(
    page,
    popup,
    ({ tab }) => {
      setMenu(null);
      setTab(tab);
      show("add");
    },
    t,
  );
  const system = useSystem(popup, show, setTab, page);
  const updates = useUpdates(popup === "updates");
  const limit = settings.maxSimultaneousDownloads;
  const downloading = snapshot.items.filter((x) => x.status === "Downloading");
  const suspended = snapshot.isPaused ?? (!snapshot.isRunning && downloading.length > 0);
  const active = suspended ? [] : downloading;
  const canResume =
    suspended || snapshot.items.some((x) => x.status === "Paused" && x.pausedByQueue);
  const names = {
    all: t("Все загрузки", "Downloads"),
    down: t("Загружаются", "Downloading"),
    clock: t("В очереди", "Queued"),
    pause: t("На паузе", "Paused"),
    up: t("Раздаются", "Seeding"),
    done: t("Готовые", "Completed"),
    error: t("Ошибки", "Errors"),
    peers: t("Торренты", "Torrents"),
    link: t("По ссылке", "Direct links"),
  };
  let rank = 0;
  const items = snapshot.items.map((row): Row => {
    const kind: Filter =
      row.status === "Downloading"
        ? suspended
          ? "pause"
          : "down"
        : row.status === "Queued"
          ? "clock"
          : row.status === "Paused"
            ? "pause"
            : row.status === "Completed"
              ? "done"
              : row.status === "Seeding"
                ? "up"
                : "error";
    return {
      ...row,
      torrent: /^magnet:|\.torrent($|[?#])/i.test(row.url),
      kind,
      rank: kind === "clock" ? ++rank : 0,
    };
  });
  const matches = (r: Row, f: Filter) =>
    f === "all" || r.kind === f || (f === "peers" && r.torrent) || (f === "link" && !r.torrent);
  const waiting = items.filter((r) => r.rank);
  const canDrag = !sort && !query && ["all", "clock", "link", "peers"].includes(filter);
  const rows = items.filter(
    (r) => matches(r, filter) && r.fileName.toLowerCase().includes(query.toLowerCase()),
  );
  const field = (r: Row) =>
    [
      r.status === "Downloading" ? 0 : r.rank ? 1 : 2,
      r.fileName,
      parseSizeToMb(r.totalSize),
      r.status,
      r.progress,
      parseSizeToMb(r.speed),
      r.eta,
    ][Math.abs(sort)];
  rows.sort((a, b) => {
    const x = field(a),
      y = field(b);
    return (
      (sort < 0 ? -1 : 1) * (typeof x === "number" ? x - Number(y) : x.localeCompare(String(y)))
    );
  });
  const selected = rows.find((x) => x.id === focus) ?? rows[0];
  const reset = () => {
    setFilter("all");
    setQuery("");
    setSort(0);
  };
  function move(r: Row, to: number) {
    const other = waiting[to - 1];
    if (other && other.id !== r.id) {
      if (!canDrag) reset();
      setFocus(r.id);
      void page.control("move", r.id, other.id);
    }
  }
  function start(item: Row, victim?: Row) {
    setFocus(item.id);
    if (!canDrag || filter === "clock") reset();
    const other = victim ?? items.filter((r) => r.kind === "down").pop();
    if (other && limit && active.length >= limit) {
      setSwap({ item, other });
      show("confirm");
    } else void page.control("start", item.id);
  }
  function act(r: Row) {
    setFocus(r.id);
    switch (r.kind) {
      case "down":
      case "up":
        return page.control("pause", r.id);
      case "error":
        return page.retryItem(r.id);
      case "done":
        return page.reveal(r.destination, r.path);
      default:
        return start(r);
    }
  }
  const label = (r: Row) =>
    r.status === "Canceled"
      ? t("Отменено", "Canceled")
      : {
          ...names,
          down: t("Загрузка", "Downloading"),
          done: t("Готово", "Completed"),
          error: t("Ошибка", "Error"),
          up: t("Раздача", "Seeding"),
        }[r.kind];
  const actionName = (r: Row) =>
    ({
      ...names,
      down: t("Приостановить", "Pause"),
      pause: t("Продолжить", "Resume"),
      clock: t("Скачать сейчас", "Download now"),
      error: t("Повторить", "Retry"),
      done: t("В папке", "Show in folder"),
      up: t("Остановить раздачу", "Stop seeding"),
    })[r.kind];
  const add = () => {
    page.setActionError(null);
    setTab(0);
    show("add");
  };
  return {
    drop,
    targets,
    confirmFiles,
    system,
    focus,
    active,
    marked: rows.filter((r) => r.selected),
    page,
    updates,
    t,
    filter,
    setFilter,
    query,
    setQuery,
    sort,
    setSort,
    panel,
    setPanel,
    slim,
    setSlim,
    setFocus,
    popup,
    show,
    menu,
    setMenu,
    swap,
    tab,
    setTab,
    limit,
    suspended,
    canResume,
    names,
    items,
    matches,
    waiting,
    canDrag,
    rows,
    selected,
    reset,
    move,
    start,
    act,
    label,
    actionName,
    add,
  };
}
export type Desktop = ReturnType<typeof useDesktop>;
