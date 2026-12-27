import { useEffect, useRef, useState } from "react";
import type { Desktop, Popup } from "../model/useDesktop";
import {
  inspectTorrent,
  type TorrentInput,
  applyPreset,
  clampNonNegative,
} from "../model/useDownloaderPage";
import { SettingsDialog } from "../../../widgets/settings-dialog/ui/SettingsDialog";
import { About, FilesDialog } from "./QueuePanels";
import { pick, size, useVolumes } from "../model/useSystem";
import { Icon } from "./Icon";
import { openUrl } from "@tauri-apps/plugin-opener";

function AddForm({ d }: { d: Desktop }) {
  const { t, page, tab } = d;
  const [list, setList] = useState(""),
    [busy, setBusy] = useState(false);
  const [torrent, setTorrent] = useState<TorrentInput>();
  const [error, setError] = useState("");
  const [folder, setFolder] = useState(page.destination);
  const [disk] = useVolumes([folder]);
  const chosenSize =
    tab === 2 && torrent
      ? torrent.selection.reduce((sum, i) => sum + torrent.files[i - 1][1], 0)
      : 0;
  const full = !!disk && chosenSize > disk[1];
  const valid =
    !full &&
    (tab === 2 ? !!torrent?.selection.length : !!(tab === 1 ? list : page.urlInput).trim()) &&
    !!folder.trim();
  async function submit(start: boolean) {
    if (!valid || busy) return;
    setBusy(true);
    if (
      await page.submitLinks(
        tab === 1 ? list : null,
        start,
        tab === 2 ? torrent : undefined,
        folder,
      )
    ) {
      d.reset();
      d.show(null);
    }
    setBusy(false);
  }
  return (
    <>
      <div className="segments">
        {[t("Ссылка / magnet", "Link / magnet"), t("Список", "List"), t("Торрент", "Torrent")].map(
          (s, i) => (
            <button key={i} className={tab === i ? "chosen" : ""} onClick={() => d.setTab(i)}>
              <Icon name={i === 0 ? "link" : i === 1 ? "list" : "peers"} />
              {s}
            </button>
          ),
        )}
      </div>
      {tab === 0 && (
        <>
          <label>
            URL
            <div className="inline">
              <input
                placeholder="https://"
                value={page.urlInput}
                onChange={(e) => page.setUrlInput(e.target.value)}
              />
              <button className="secondary" onClick={page.pasteFromClipboard}>
                {t("Вставить", "Paste")}
              </button>
            </div>
          </label>
          <label>
            {t("Имя файла", "File name")}
            <input
              value={page.fileName}
              onChange={(e) => page.setFileName(e.target.value)}
              placeholder={t("Из ссылки", "From URL")}
            />
          </label>
        </>
      )}
      {tab === 1 && (
        <>
          <label>
            {t("Одна ссылка в строке", "One link per line")}
            <textarea rows={5} value={list} onChange={(e) => setList(e.target.value)} />
          </label>
          <label>
            {t("Импорт TXT", "Import TXT")}
            <input
              type="file"
              accept=".txt,text/plain"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) setList(await file.text());
              }}
            />
          </label>
        </>
      )}
      {tab === 2 && (
        <>
          <label>
            {t("Файл .torrent", "Torrent file")}
            <input
              type="file"
              accept=".torrent,application/x-bittorrent"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                setTorrent(undefined);
                setError("");
                if (!file) return;
                setBusy(true);
                try {
                  setTorrent(await inspectTorrent(file));
                } catch (err) {
                  setError(String(err));
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
          {error && <span className="error">{error}</span>}
          {torrent && (
            <>
              <div className="inline">
                <strong style={{ overflowWrap: "anywhere" }}>{torrent.name}</strong>
                <button
                  className="secondary"
                  onClick={() =>
                    setTorrent({
                      ...torrent,
                      selection:
                        torrent.selection.length === torrent.files.length
                          ? []
                          : torrent.files.map((_, i) => i + 1),
                    })
                  }
                >
                  {torrent.selection.length === torrent.files.length
                    ? t("Снять все", "Clear all")
                    : t("Выбрать все", "Select all")}
                </button>
              </div>
              <div style={{ maxHeight: "20vh", overflowY: "auto" }}>
                {torrent.files.map(([name, size], i) => (
                  <label
                    key={i}
                    style={{
                      display: "flex",
                      flexDirection: "row",
                      alignItems: "center",
                      overflowWrap: "anywhere",
                    }}
                  >
                    <input
                      style={{ width: 16, flexShrink: 0 }}
                      type="checkbox"
                      checked={torrent.selection.includes(i + 1)}
                      onChange={(e) =>
                        setTorrent({
                          ...torrent,
                          selection: e.target.checked
                            ? [...torrent.selection, i + 1]
                            : torrent.selection.filter((n) => n !== i + 1),
                        })
                      }
                    />
                    {name} · {(size / 1048576).toFixed(2)} MB
                  </label>
                ))}
              </div>
            </>
          )}
        </>
      )}
      <label>
        {t("Сохранить в", "Save to")}
        <div className="inline">
          <input value={folder} onChange={(e) => setFolder(e.target.value)} />
          <button
            className="secondary"
            title={t("Выбрать папку", "Browse")}
            onClick={() =>
              void pick()
                .then((f) => {
                  if (f) setFolder(f);
                })
                .catch((e) => setError(String(e)))
            }
          >
            <Icon name="folder" />
          </button>
        </div>
      </label>
      {disk && (
        <small className={full ? "error" : ""}>
          {chosenSize > 0 ? size(chosenSize) + " · " : ""}
          {full
            ? t("Не хватает ", "Need another ") + size(chosenSize - disk[1])
            : t("Свободно ", "Free ") + size(disk[1])}
        </small>
      )}
      {(tab === 2 || /magnet:|\.torrent/i.test(tab === 1 ? list : page.urlInput)) && (
        <small>
          {t(
            "BitTorrent: во время загрузки вы также раздаёте данные. После завершения раздача остановится.",
            "BitTorrent shares data while downloading. Seeding stops on completion.",
          )}
        </small>
      )}
      <div className="bottom">
        <button disabled={busy || !valid} className="secondary" onClick={() => void submit(false)}>
          <Icon name="clock" />
          {t("В очередь", "Add to queue")}
        </button>
        <button
          disabled={busy || !valid || d.suspended}
          className="primary"
          onClick={() => void submit(true)}
        >
          <Icon name="down" />
          {d.suspended
            ? t("Очередь на паузе", "Queue paused")
            : !page.snapshot.isRunning && d.waiting.length
              ? t("Добавить и запустить очередь", "Add and start queue")
              : t("Скачать", "Download")}
        </button>
      </div>
    </>
  );
}

function Content({ d, mode }: { d: Desktop; mode: Popup }) {
  const { page, t, swap, show } = d;
  const close = () => show(null);
  const { settings, snapshot } = page;
  const checked = d.rows.filter((row) => row.selected).map((row) => row.id);
  switch (mode) {
    case "add":
      return <AddForm d={d} />;
    case "confirm":
      return (
        swap && (
          <>
            <b>{swap.item.fileName}</b>
            <p>
              {t(
                "Все места заняты. Вернуть в начало очереди ",
                "All slots are busy. Move this task to the front of the queue: ",
              )}
              <b>{swap.other.fileName}</b>?
            </p>
            <div className="bottom">
              <button onClick={close}>{t("Отмена", "Cancel")}</button>
              {!!swap.item.rank && (
                <button
                  className="secondary"
                  onClick={() => {
                    d.move(swap.item, 1);
                    close();
                  }}
                >
                  {t("Поставить следующей", "Queue next")}
                </button>
              )}
              <button
                className="primary"
                onClick={() => {
                  void page.control("start", swap.item.id, swap.other.id);
                  close();
                }}
              >
                {t("Запустить вместо неё", "Replace now")}
              </button>
            </div>
          </>
        )
      );
    case "updates": {
      const { beta, toggle, offer, error, retry, version } = d.updates;
      return (
        <>
          <strong>Voodoo Loader {version}</strong>
          <button className="beta-option" role="switch" aria-checked={beta} onClick={toggle}>
            {t("Получать бета-версии", "Get beta releases")}
            <span />
          </button>
          <small>
            {beta
              ? t(
                  "Стабильные и тестовые версии. Бета устанавливается отдельно.",
                  "Stable and beta builds. Beta installs separately.",
                )
              : t("Только стабильные версии.", "Stable releases only.")}
          </small>
          {error ? (
            <p role="alert">
              {t(
                "Не удалось получить подходящий пакет с GitHub.",
                "Could not find a compatible package on GitHub.",
              )}
            </p>
          ) : !offer ? (
            <p role="status">{t("Проверяем GitHub…", "Checking GitHub…")}</p>
          ) : offer.newer || offer.returnToStable ? (
            <>
              <p>
                {offer.returnToStable
                  ? t(
                      "Последняя стабильная версия старше установленной беты: ",
                      "The latest stable version predates this beta: ",
                    )
                  : t("Доступна версия ", "Available: ")}
                {offer.tag}
              </p>
              <small>
                {offer.name} ·{" "}
                {offer.name.includes("portable")
                  ? t("Распакуйте архив вручную.", "Extract the archive manually.")
                  : t(
                      "Запустите установщик после скачивания.",
                      "Run the installer after download.",
                    )}
              </small>
              <button
                className="primary"
                onClick={() =>
                  void openUrl(offer.url).catch(() =>
                    page.setActionError(t("Не удалось открыть ссылку.", "Could not open link.")),
                  )
                }
              >
                <Icon name="down" />
                {offer.beta
                  ? t("Скачать бету", "Download beta")
                  : t("Скачать стабильную версию", "Download stable")}
              </button>
            </>
          ) : (
            <p>{t("Обновлений нет", "Up to date")}</p>
          )}
          <button className="secondary" disabled={!offer && !error} onClick={retry}>
            {t("Проверить ещё раз", "Check again")}
          </button>
        </>
      );
    }
    case "settings":
      return (
        <>
          <label>
            {t("Язык", "Language")}
            <select
              value={settings.language}
              onChange={(e) =>
                page.setSettings({ ...settings, language: e.target.value === "ru" ? "ru" : "en" })
              }
            >
              <option value="ru">Русский</option>
              <option value="en">English</option>
            </select>
          </label>
          <button
            className="beta-option"
            role="switch"
            aria-checked={!!d.system.prefs?.auto}
            disabled={!d.system.prefs}
            onClick={() => d.system.change({ auto: !d.system.prefs?.auto })}
          >
            {t("Запускать при входе в систему", "Launch at login")}
            <span />
          </button>
          <label>
            {t("При нажатии на крестик", "When closing the window")}
            <select
              disabled={!d.system.prefs?.tray}
              value={d.system.prefs?.hide && d.system.prefs?.tray ? "hide" : "exit"}
              onChange={(e) => d.system.change({ hide: e.target.value === "hide" })}
            >
              <option value="hide">{t("Сворачивать в трей", "Minimize to tray")}</option>
              <option value="exit">{t("Закрывать программу", "Exit application")}</option>
            </select>
          </label>
          <label>
            {t("Папка по умолчанию", "Default folder")}
            <div className="inline">
              <input
                value={page.destination}
                onChange={(e) => page.setDestination(e.target.value)}
              />
              <button title={t("Выбрать папку", "Browse")} onClick={page.browseDestinationFolder}>
                <Icon name="folder" />
              </button>
            </div>
          </label>
          <button
            className="secondary"
            onClick={() => {
              close();
              page.openSettingsDialog();
            }}
          >
            {t("Расширенные настройки", "Advanced settings")}
          </button>
        </>
      );
    case "about":
      return <About d={d} />;
    case "preview":
      return <code>{page.previewCommand}</code>;
    case "remove":
    case "repeat":
      return <FilesDialog d={d} repeat={mode === "repeat"} />;
    case "clear":
      return (
        <>
          <p>{t("Убрать все задачи из списка?", "Remove every task from the list?")}</p>
          <div className="bottom">
            <button onClick={close}>{t("Отмена", "Cancel")}</button>
            <button
              className="secondary"
              onClick={() => {
                void page.clearQueue();
                close();
              }}
            >
              {t("Очистить", "Clear")}
            </button>
          </div>
        </>
      );
    case "logs":
      return (
        <>
          <div className="logs">
            {snapshot.logs.map((l, i) => (
              <p key={i}>
                {l.level} · {l.message}
              </p>
            ))}
            {!snapshot.logs.length && t("Нет записей", "Empty log")}
          </div>
          <button onClick={page.clearLogs}>{t("Очистить журнал", "Clear log")}</button>
        </>
      );
    case "tools":
      return (
        <div className="tools">
          <button
            disabled={!d.rows.length}
            onClick={() =>
              void page.setAllSelected(
                checked.length !== d.rows.length,
                d.rows.map((r) => r.id),
              )
            }
          >
            {t("Отметить / снять видимые", "Toggle visible")} · {checked.length} / {d.rows.length}
          </button>
          <button
            disabled={!d.marked.some((x) => x.kind === "done" || x.kind === "error")}
            onClick={() =>
              d.confirmFiles(
                "repeat",
                d.marked.filter((x) => x.kind === "done" || x.kind === "error"),
              )
            }
          >
            {t("Повторить отмеченные", "Retry checked")}
          </button>
          <button disabled={!checked.length} onClick={() => d.confirmFiles("remove", d.marked)}>
            {t("Убрать отмеченные", "Remove checked")}
          </button>
          <button
            disabled={checked.length !== 1 || !d.rows.some((row) => row.selected && row.path)}
            onClick={() => void page.openSelectedFile(checked[0])}
          >
            {t("Открыть файл", "Open file")}
          </button>
          <button onClick={page.retryFailed}>{t("Повторить ошибки", "Retry failed")}</button>
          <button
            disabled={!d.rows.some((x) => x.kind === "error")}
            onClick={() =>
              d.confirmFiles(
                "remove",
                d.rows.filter((x) => x.kind === "error"),
              )
            }
          >
            {t("Убрать ошибки", "Remove failed")}
          </button>
          <button onClick={page.stopQueue}>{t("Остановить очередь", "Stop queue")}</button>
          <button disabled={!d.items.length} onClick={() => d.confirmFiles("remove", d.items)}>
            {t("Очистить очередь", "Clear queue")}
          </button>
          <button
            onClick={async () => {
              await page.previewCurrentCommand();
              show("preview");
            }}
          >
            {t("Предпросмотр команды", "Preview command")}
          </button>
          <button onClick={() => show("about")}>{t("О программе", "About")}</button>
        </div>
      );
  }
}

export function Dialogs({ d }: { d: Desktop }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { popup, t, page } = d;
  useEffect(() => {
    if (popup) ref.current?.showModal();
    else ref.current?.close();
  }, [popup]);
  const titles = {
    add: t("Новая загрузка", "New download"),
    settings: t("Настройки", "Settings"),
    logs: t("Журнал", "Log"),
    tools: t("Другие действия", "More actions"),
    about: t("О программе", "About"),
    confirm: t("Скачать сейчас?", "Download now?"),
    clear: t("Очистить очередь", "Clear queue"),
    remove: t("Удаление", "Remove"),
    repeat: t("Скачать заново", "Download again"),
    updates: t("Обновления", "Updates"),
    preview: t("Предпросмотр", "Preview"),
  };
  return (
    <>
      <dialog ref={ref} aria-labelledby="modalName" onCancel={() => d.show(null)}>
        {popup && (
          <>
            <div className="modalTitle">
              <h2 id="modalName">{titles[popup]}</h2>
              <button aria-label={t("Закрыть", "Close")} onClick={() => d.show(null)}>
                <Icon name="close" />
              </button>
            </div>
            <div className="form">
              <Content d={d} mode={popup} />
              {page.actionError && <span className="error">{page.actionError}</span>}
            </div>
          </>
        )}
      </dialog>
      <SettingsDialog
        dialogSettings={page.dialogSettings}
        onClose={page.closeSettingsDialog}
        onApply={page.applySettingsDialog}
        onUpdateDraft={page.updateDraft}
        onBrowseCustomAria2Path={page.browseCustomAria2Path}
        onApplyPreset={applyPreset}
        onClampNonNegative={clampNonNegative}
      />
    </>
  );
}
