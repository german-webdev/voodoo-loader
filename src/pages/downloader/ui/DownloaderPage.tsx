import { useEffect, useRef } from "react";
import { filters, useDesktop } from "../model/useDesktop";
import { parseSizeToMb } from "../../../shared/lib/numbers";
import { Icon } from "./Icon";
import { QueueTable, QueueMenu, Inspector } from "./QueueTable";
import { Dialogs } from "./Dialogs";
import mark from "./art/mark.svg";
import wordmark from "./art/wordmark.svg";
import { Folder, Selection } from "./QueuePanels";
import "./desktop.css";
import "./beta.css";

export function DownloaderPage() {
  const d = useDesktop();
  const { page, t, selected } = d;
  const { snapshot, settings } = page;
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (d.popup || page.dialogSettings) return;
      if (e.key === "Escape") {
        if (d.menu) d.setMenu(null);
        else if (d.panel) d.setPanel(false);
        else d.reset();
      }
      if (e.ctrlKey && ["KeyK", "KeyN"].includes(e.code)) {
        e.preventDefault();
        if (e.code === "KeyK") search.current?.focus();
        else d.add();
      }
      if (selected?.rank && d.canDrag && e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault();
        const up = e.key === "ArrowUp";
        d.move(selected, e.shiftKey ? (up ? 1 : d.waiting.length) : selected.rank + (up ? -1 : 1));
      }
    }
    function close(e: PointerEvent) {
      if (!(e.target as Element).closest("#pop")) d.setMenu(null);
    }
    document.addEventListener("keydown", keys);
    document.addEventListener("pointerdown", close);
    return () => {
      document.removeEventListener("keydown", keys);
      document.removeEventListener("pointerdown", close);
    };
  }, [d, page.dialogSettings, selected]);
  const speed = d.items.reduce((v, r) => v + (r.kind === "down" ? parseSizeToMb(r.speed) : 0), 0);
  const nav = filters.map((key) => (
    <button
      data-go={"filter:" + key}
      title={d.names[key]}
      key={key}
      aria-pressed={d.filter === key}
      onClick={() => d.setFilter(key)}
    >
      <Icon name={key} />
      <span>{d.names[key]}</span>
      <small>{d.items.filter((r) => d.matches(r, key)).length}</small>
    </button>
  ));
  return (
    <div
      lang={settings.language}
      className={"a2" + (d.panel ? " withPanel" : "") + (d.slim ? " slim" : "")}
    >
      <header>
        <div className="brand">
          <img src={mark} alt="" />
          <img src={wordmark} alt="Voodoo Loader" />
        </div>
        <div className="spacer" />
        <label className="search">
          <Icon name="search" />
          <input
            ref={search}
            type="search"
            placeholder={t("Поиск загрузок", "Search downloads")}
            value={d.query}
            onChange={(e) => d.setQuery(e.target.value)}
          />
          <kbd>Ctrl K</kbd>
        </label>
        <button
          className={d.updates.offer?.newer ? "has-update" : undefined}
          title={t("Обновления", "Updates")}
          aria-label={
            d.updates.offer?.newer
              ? t("Доступна версия ", "New version ") + d.updates.offer.tag
              : t("Обновления", "Updates")
          }
          onClick={() => d.show("updates")}
        >
          <Icon name="bell" />
        </button>
        <button title={t("Настройки", "Settings")} onClick={() => d.show("settings")}>
          <Icon name="gear" />
        </button>
        <button title={t("Другие действия", "More actions")} onClick={() => d.show("tools")}>
          <Icon name="more" />
        </button>
      </header>
      <div id="workspace">
        <aside id="rail">
          <button className="primary" aria-label={t("Добавить", "Add download")} onClick={d.add}>
            <Icon name="plus" />
            {!d.slim && t("Добавить", "Add download")}
          </button>
          <nav>{nav.slice(0, 7)}</nav>
          <nav>{nav.slice(7)}</nav>
          <div className="art">
            <div className="sigil">
              <img src={mark} alt="" />
            </div>
          </div>
          <Folder d={d} />
        </aside>
        <main>
          <div className="toolbar">
            <button aria-label={t("Боковая панель", "Sidebar")} onClick={() => d.setSlim(!d.slim)}>
              <Icon name="collapse" />
            </button>
            <h1>{d.names[d.filter]}</h1>
            <div className="spacer" />
            {!d.canDrag && (
              <button id="orderReset" title={t("Порядок очереди", "Queue order")} onClick={d.reset}>
                <Icon name="retry" />
                {t("Порядок очереди", "Queue order")}
              </button>
            )}
            <label className="slots">
              <span>
                {t("Занято", "Active")} {d.active.length} /
              </span>
              <select
                aria-label={t("Одновременно", "Parallel")}
                value={d.limit}
                onChange={(e) => void page.control("limit", "", undefined, Number(e.target.value))}
              >
                {[...new Set([0, 1, 2, 3, 4, 5, d.limit])].map((n) => (
                  <option key={n} value={n}>
                    {n || "∞"}
                  </option>
                ))}
              </select>
            </label>
            <button
              data-go="drawer"
              className="secondary"
              disabled={!selected}
              aria-pressed={d.panel}
              onClick={() => d.setPanel(!d.panel)}
            >
              <Icon name="side" />
              {t("Свойства", "Details")}
            </button>
            <button
              data-go="pauseAll"
              className="secondary"
              disabled={!snapshot.isRunning && !d.waiting.length && !d.canResume}
              onClick={snapshot.isRunning ? page.pauseQueue : page.startQueue}
            >
              <Icon name={snapshot.isRunning ? "pause" : "play"} />
              {snapshot.isRunning
                ? t("Пауза для всех", "Pause all")
                : d.canResume
                  ? t("Продолжить все", "Resume all")
                  : t("Запустить", "Start queue")}
            </button>
            <button
              className="secondary"
              title={t("Папка загрузок", "Downloads folder")}
              onClick={() =>
                void page.reveal(selected?.id === d.focus ? selected.destination : page.destination)
              }
            >
              <Icon name="folder" />
            </button>
          </div>
          <Selection d={d} />
          <div id="content">
            <QueueTable d={d} />
            <Inspector d={d} />
          </div>
        </main>
      </div>
      <footer>
        <span className="down">
          <Icon name="down" size={16} />
          {speed.toFixed(1)} {t("МБ/с", "MB/s")}
        </span>
        <button onClick={() => d.show("settings")}>
          <Icon name="speed" />
          {settings.speedPreset}
        </button>
        <div className="spacer" />
        <span className="hint">
          {t("Загрузок", "Downloads")}: {d.items.length}
        </span>
        <button onClick={() => d.show("logs")}>
          <Icon name="list" />
          {t("Журнал", "Log")}
        </button>
        <button
          onClick={() =>
            page.setSettings({ ...settings, language: settings.language === "ru" ? "en" : "ru" })
          }
        >
          {settings.language.toUpperCase()}
        </button>
      </footer>
      <QueueMenu d={d} />
      {d.drop.hover && !d.popup && (
        <div role="status" className="dropHint">
          {t("Отпустите .torrent, список .txt или ссылку", "Drop a .torrent, .txt list or link")}
        </div>
      )}
      <Dialogs d={d} />
      {page.actionError && !d.popup && (
        <button id="message" onClick={() => page.setActionError(null)}>
          {page.actionError}
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}
