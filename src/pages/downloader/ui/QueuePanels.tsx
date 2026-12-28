import { useEffect, useState } from "react";
import type { Desktop, Row } from "../model/useDesktop";
import { previewFiles, size, useVolumes } from "../model/useSystem";
import { Icon } from "./Icon";
import mark from "./art/mark.svg";
import { openUrl } from "@tauri-apps/plugin-opener";

export function Folder({ d }: { d: Desktop }) {
  const { t, page, marked, selected, focus } = d;
  const chosen =
    marked.length > 1 ? marked : selected && focus === selected.id ? [selected] : marked;
  const paths = [...new Set(chosen.length ? chosen.map((x) => x.destination) : [page.destination])];
  const disks = useVolumes(paths);
  return (
    <section className="diskCard">
      <button
        className="space"
        title={paths.join("\n")}
        onClick={() => (paths.length === 1 ? void page.reveal(paths[0]) : d.setPanel(true))}
      >
        <Icon name="disk" />
        <span>
          <small>
            {!chosen.length
              ? t("По умолчанию", "Default folder")
              : paths.length > 1
                ? t("Несколько папок", "Multiple folders")
                : t("Папка загрузки", "Download folder")}
          </small>
          {paths.length === 1 ? paths[0] : t("Папок: ", "Folders: ") + paths.length}
        </span>
      </button>
      {disks.map(([name, free, total]) => (
        <div key={name} title={size(free) + " / " + size(total)}>
          <div className="diskLabel">
            <b>{name}</b>
            {t("Свободно ", "Free ")}
            {size(free)}
          </div>
          <div className="capacity">
            <i
              style={{
                width: 100 * (1 - free / total) + "%",
                background:
                  free / total < 0.05
                    ? "var(--bad)"
                    : free / total < 0.15
                      ? "var(--amber)"
                      : "var(--aqua)",
              }}
            />
          </div>
        </div>
      ))}
    </section>
  );
}

export function Selection({ d }: { d: Desktop }) {
  const { t, marked, page } = d;
  if (!marked.length) return null;
  const some = (...s: string[]) => marked.filter((r) => s.includes(r.status));
  const pause = some("Queued", "Downloading"),
    start = marked.filter((r) => r.kind === "pause" || r.kind === "clock"),
    repeat = some("Completed", "Canceled", "Failed");
  const apply = (rows: Row[], action: string) =>
    void page.batch(
      rows.map((x) => x.id),
      action,
    );
  return (
    <div className="bulk">
      <strong>
        {t("Отмечено", "Selected")}: {marked.length}
      </strong>
      <button disabled={!pause.length} onClick={() => apply(pause, "pause")}>
        <Icon name="pause" />
        {t("Пауза", "Pause")}
      </button>
      <button disabled={!start.length} onClick={() => apply(start, "start")}>
        <Icon name="play" />
        {t("Запустить", "Start")}
      </button>
      <button disabled={!repeat.length} onClick={() => d.confirmFiles("repeat", repeat)}>
        <Icon name="retry" />
        {t("Скачать заново", "Download again")}
      </button>
      <button className="danger" onClick={() => d.confirmFiles("remove", marked)}>
        {t("Удалить", "Remove")}
      </button>
      <div className="spacer" />
      <button
        title={t("Снять отметки", "Clear selection")}
        onClick={() =>
          void page.setAllSelected(
            false,
            marked.map((r) => r.id),
          )
        }
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

export function FilesDialog({ d, repeat }: { d: Desktop; repeat: boolean }) {
  const { t, page, targets } = d;
  const [files, setFiles] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const ids = targets.map((x) => x.id);
  useEffect(() => {
    let active = true;
    previewFiles(targets.map((x) => x.id))
      .then((list) => {
        if (active) setFiles(list ?? []);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [targets]);
  const run = async (action: string) => {
    setBusy(true);
    if (await page.batch(ids, action, files)) d.show(null);
    setBusy(false);
  };
  return (
    <>
      <strong>
        {repeat
          ? t("Скачать с начала", "Download from scratch")
          : t("Удалить загрузки", "Remove downloads")}{" "}
        ({ids.length})
      </strong>
      <small>{targets.map((x) => x.fileName).join(", ")}</small>
      {error && <p className="error">{error}</p>}
      {files && files.length > 0 && (
        <div className="logs">
          {files.map((f) => (
            <p key={f}>{f}</p>
          ))}
        </div>
      )}
      {!repeat && (
        <small>
          {t(
            "По умолчанию файлы останутся на диске. При удалении с диска активные загрузки остановятся.",
            "Files are kept by default. Deleting files stops the selected downloads.",
          )}
        </small>
      )}
      {confirm ? (
        <>
          <p>
            {t("Переместить перечисленные файлы в корзину?", "Move the listed files to the trash?")}
          </p>
          <div className="bottom">
            <button onClick={() => setConfirm(false)}>{t("Отмена", "Cancel")}</button>
            <button
              className="danger"
              disabled={busy}
              onClick={() => void run(repeat ? "replace" : "trash")}
            >
              {repeat ? t("Заменить", "Replace") : t("В корзину", "Move to trash")}
            </button>
          </div>
        </>
      ) : (
        <>
          {repeat && d.suspended && (
            <small>
              {t(
                "Очередь на паузе. Загрузка начнётся после возобновления.",
                "Queue paused; downloads will start on resume.",
              )}
            </small>
          )}
          <button
            className="primary"
            disabled={busy || !!(repeat && !files)}
            onClick={() => void run(repeat ? "copy" : "remove")}
          >
            {repeat
              ? files?.length
                ? t("Сохранить копию", "Save a copy")
                : t("Скачать заново", "Download again")
              : t("Удалить только из списка", "Remove from list only")}
          </button>
          {!!files?.length && (
            <button className="secondary danger" disabled={busy} onClick={() => setConfirm(true)}>
              {repeat
                ? t("Заменить файлы…", "Replace files…")
                : t("Удалить из списка и с диска…", "Remove and delete files…")}
            </button>
          )}
          <button onClick={() => d.show(null)}>{t("Отмена", "Cancel")}</button>
        </>
      )}
    </>
  );
}

export function About({ d }: { d: Desktop }) {
  const { t, updates } = d;
  return (
    <section className="aboutBox">
      <img src={mark} alt="" />
      <h2>Voodoo Loader</h2>
      <small>
        {t("Версия", "Version")} {updates.version} · Windows / Ubuntu
      </small>
      <p>
        {t(
          "Бесплатный менеджер загрузок для прямых ссылок, торрентов и magnet. Соберите файлы в одну очередь, выберите, что скачать первым, и возвращайтесь к загрузкам после перезапуска.",
          "A free download manager for direct links, torrents and magnets. Keep files in one queue, decide what downloads first and resume after restarting.",
        )}
      </p>
      <small>aria2c 1.37.0 · HTTP(S) / FTP / BitTorrent v1</small>
      <div className="bottom">
        <button
          className="secondary"
          onClick={() => void openUrl("https://github.com/german-webdev/voodoo-loader")}
        >
          {t("Проект на GitHub", "GitHub project")}
        </button>
        <button className="primary" onClick={() => d.show("updates")}>
          {t("Обновления", "Updates")}
        </button>
      </div>
    </section>
  );
}
