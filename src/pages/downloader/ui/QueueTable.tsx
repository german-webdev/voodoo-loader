import { useState, useRef } from "react";
import type { CSSProperties, MouseEvent } from "react";
import type { Desktop, Row } from "../model/useDesktop";
import { size } from "../model/useSystem";
import { Icon } from "./Icon";
import mark from "./art/mark.svg";

function Status({ d, r }: { d: Desktop; r: Row }) {
  const { t } = d,
    info = r.info;
  const phase: Record<string, string> = {
    meta: t("Метаданные", "Metadata"),
    check: t("Проверка", "Checking"),
    search: t("Поиск пиров", "Finding peers"),
    idle: t("Нет данных", "Waiting for data"),
    connect: t("Соединение", "Connecting"),
  };
  const text =
    r.kind === "done"
      ? ""
      : r.kind === "clock" && r.rank === 1
        ? t("Следующая", "Next")
        : r.kind !== "down" || !info
          ? d.label(r)
          : (phase[info.phase] ??
            (r.torrent
              ? t("С:", "S:") + (info.seeds ?? "–") + t(" П:", " P:") + (info.peers ?? "–")
              : (info.connections ?? "–") + t(" соед.", " conn.")));
  const title =
    r.error ||
    [
      text || d.label(r),
      r.kind === "down" && r.torrent && info
        ? t("Сиды: ", "Seeds: ") +
          (info.seeds ?? "–") +
          t(" · Пиры: ", " · Peers: ") +
          (info.peers ?? "–")
        : "",
    ]
      .filter(Boolean)
      .join(" ");
  return (
    <span className={"status " + r.kind} title={title} aria-label={title}>
      <Icon name={r.kind === "done" ? "tick" : r.kind} size={15} />
      {text}
    </span>
  );
}
function Action({ d, r, full = false }: { d: Desktop; r: Row; full?: boolean }) {
  return (
    <button
      className={full ? "secondary" : ""}
      disabled={d.suspended && (!!r.rank || r.status === "Paused")}
      title={d.actionName(r)}
      aria-label={d.actionName(r)}
      onClick={() => void d.act(r)}
    >
      <Icon
        name={
          r.kind === "down" || r.kind === "up"
            ? "pause"
            : r.kind === "done"
              ? "folder"
              : r.kind === "error"
                ? "retry"
                : "play"
        }
      />
      {full && d.actionName(r)}
    </button>
  );
}
function more(d: Desktop, r: Row, e: MouseEvent) {
  e.preventDefault();
  d.setFocus(r.id);
  const rect = e.currentTarget.getBoundingClientRect();
  d.setMenu({
    id: r.id,
    x: Math.max(6, Math.min(e.clientX || rect.x, window.innerWidth - 252)),
    y: Math.max(6, Math.min(e.clientY || rect.y, window.innerHeight - 312)),
  });
}
function MenuButton({ d, r }: { d: Desktop; r: Row }) {
  return (
    <button
      title={d.t("Действия", "Actions")}
      aria-label={d.t("Действия", "Actions")}
      onClick={(e) => more(d, r, e)}
    >
      <Icon name="more" />
    </button>
  );
}
function Moves({ d, r }: { d: Desktop; r: Row }) {
  const { t, move, waiting } = d;
  const steps = [
    { icon: "up", label: t("Выше", "Up"), to: r.rank - 1 },
    { icon: "top", label: t("В начало", "First"), to: 1 },
    { icon: "down", label: t("Ниже", "Down"), to: r.rank + 1 },
    { icon: "bottom", label: t("В конец", "Last"), to: waiting.length },
  ] as const;
  return (
    <div className="steps">
      {steps.map(({ icon, label, to }) => {
        const defer = icon === "bottom" && r.kind === "down" && waiting.length > 0;
        return (
          <button
            key={icon}
            title={label}
            className="secondary"
            disabled={!defer && (!r.rank || to === r.rank || to < 1 || to > waiting.length)}
            onClick={() => {
              if (defer) void d.page.control("defer", r.id);
              else move(r, to);
            }}
          >
            <Icon name={icon} />
            {label}
          </button>
        );
      })}
    </div>
  );
}
export function QueueMenu({ d }: { d: Desktop }) {
  const { t, page, menu, setMenu } = d;
  const r = d.items.find((x) => x.id === menu?.id);
  if (!r || !menu) return null;
  return (
    <div id="pop" style={{ left: menu.x, top: menu.y }} onClick={() => setMenu(null)}>
      {(r.rank > 0 || r.kind === "down") && (
        <>
          <Moves d={d} r={r} />
          <hr />
        </>
      )}
      <button
        onClick={() => void d.act(r)}
        disabled={d.suspended && (!!r.rank || r.status === "Paused")}
      >
        <Icon name={r.kind === "down" ? "pause" : "play"} />
        {d.actionName(r)}
      </button>
      {r.path && r.kind === "done" && (
        <button onClick={() => void page.openSelectedFile(r.id)}>
          <Icon name="play" />
          {t("Открыть файл", "Open file")}
        </button>
      )}
      {r.rank > 0 && (
        <button onClick={() => void page.control("pause", r.id)}>
          <Icon name="pause" />
          {t("Приостановить", "Pause")}
        </button>
      )}
      {r.status === "Paused" && (
        <button onClick={() => void page.control("enqueue", r.id)}>
          <Icon name="clock" />
          {t("Вернуть в очередь", "Return to queue")}
        </button>
      )}
      <button onClick={() => void page.setItemSelected(r.id, !r.selected)}>
        <Icon name="tick" />
        {r.selected ? t("Снять отметку", "Uncheck") : t("Отметить", "Check")}
      </button>
      {["done", "error"].includes(r.kind) && (
        <button onClick={() => d.confirmFiles("repeat", [r])}>
          <Icon name="retry" />
          {t("Скачать заново", "Download again")}
        </button>
      )}
      <button onClick={() => d.confirmFiles("remove", [r])}>
        <Icon name="close" />
        {t("Удалить…", "Remove…")}
      </button>
      <hr />
      <button onClick={() => d.setPanel(true)}>
        <Icon name="info" />
        {t("Свойства", "Details")}
      </button>
    </div>
  );
}
function Details({ r, d }: { r: Row; d: Desktop }) {
  const { t } = d;
  const [tab, set] = useState(0);
  const info = r.info!;
  const names = r.torrent
    ? [t("Пиры", "Peers"), t("Файлы", "Files"), t("Трекеры", "Trackers")]
    : [t("Соединения", "Connections"), t("Источники", "Sources")];
  const list = r.torrent ? (tab === 1 ? info.files : info.trackers) : info.sources;
  return (
    <section className="network">
      <div className="segments">
        {names.map((name, i) => (
          <button className={tab === i ? "chosen" : ""} key={i} onClick={() => set(i)}>
            {name}
          </button>
        ))}
      </div>
      {r.torrent &&
        r.kind === "down" &&
        (info.phase === "search" || info.phase === "meta") &&
        info.connections === 0 && (
          <small role="status">
            {t(
              "Нет подключений к пирам. Поиск продолжается. Если так и остаётся, проверьте доступность раздачи и сети.",
              "No peer connections yet. Still searching. Check swarm availability and network access if this persists.",
            )}
          </small>
        )}
      {tab === 0 ? (
        <dl>
          {r.torrent ? (
            <>
              <dt>{t("Сиды / пиры", "Seeds / peers")}</dt>
              <dd>
                {info.seeds ?? "—"} / {info.peers ?? "—"}
              </dd>
              <dt>{t("Отдача", "Upload")}</dt>
              <dd>{info.upload || "—"}</dd>
              <dt>{t("Отдано", "Uploaded")}</dt>
              <dd>{info.uploaded || "—"}</dd>
            </>
          ) : (
            <>
              <dt>{t("Соединения", "Connections")}</dt>
              <dd>{info.connections ?? "—"}</dd>
            </>
          )}
          <dt>{t("Скачано", "Downloaded")}</dt>
          <dd>{size(info.downloaded)}</dd>
          <dt>{t("Изменение", "Last change")}</dt>
          <dd>{info.lastChange ? new Date(info.lastChange * 1000).toLocaleTimeString() : "—"}</dd>
        </dl>
      ) : (
        <div className="sources">
          {list?.length
            ? list.map((x, i) => <p key={i}>{x}</p>)
            : t("Нет сведений", "No details yet")}
        </div>
      )}
    </section>
  );
}
export function Inspector({ d }: { d: Desktop }) {
  const { t, selected: r } = d;
  if (!r || !d.panel) return null;
  return (
    <section id="inspector">
      <div className="detailTop">
        {t("Свойства", "Details")}
        <button aria-label={t("Закрыть", "Close")} onClick={() => d.setPanel(false)}>
          <Icon name="close" />
        </button>
      </div>
      <div className="detailHero">
        <div className={"dial " + r.kind} style={{ "--pct": r.progress + "%" } as CSSProperties}>
          <b>{Math.round(r.progress)}%</b>
        </div>
      </div>
      <h3>{r.fileName}</h3>
      {r.error && <small className="error">{r.error}</small>}
      <Status d={d} r={r} />
      <dl>
        <dt>{t("Размер", "Size")}</dt>
        <dd>{r.totalSize}</dd>
        <dt>{t("Источник", "Source")}</dt>
        <dd>{r.torrent ? "BitTorrent" : r.url.split(":")[0].toUpperCase().slice(0, 8)}</dd>
        <dt>{t("Скорость", "Speed")}</dt>
        <dd>{r.kind === "down" ? r.speed : "—"}</dd>
        <dt>{t("Осталось", "Time left")}</dt>
        <dd>{r.kind === "down" ? r.eta : "—"}</dd>
        <dt>{t("Папка", "Folder")}</dt>
        <dd>{r.destination}</dd>
      </dl>
      {r.info && <Details key={r.id} d={d} r={r} />}
      {r.rank > 0 && (
        <div className="position">
          {t("В очереди", "Queue")}: {r.rank} / {d.waiting.length}
          <Moves d={d} r={r} />
        </div>
      )}
      <div className="detailButtons">
        <Action d={d} r={r} full />
        <MenuButton d={d} r={r} />
      </div>
    </section>
  );
}
export function QueueTable({ d }: { d: Desktop }) {
  const { t, sort, rows, canDrag, selected, setFocus } = d;
  const [target, setTarget] = useState("");
  const [width, setWidth] = useState<number>();
  const dragged = useRef("");
  const stop = () => {
    setTarget("");
    dragged.current = "";
  };
  return (
    <section
      id="queue"
      style={{ "--status-width": width ? width + "px" : undefined } as CSSProperties}
    >
      <div id="columns" className="grid">
        <span className="rank">№</span>
        {[
          t("Имя", "Name"),
          t("Размер", "Size"),
          t("Активность", "Activity"),
          t("Прогресс", "Progress"),
          t("Скорость", "Speed"),
          t("Осталось", "Time left"),
        ].map((s, i) => (
          <button
            key={i}
            data-testid={i === 2 ? "queue-head-status" : undefined}
            onClick={() => d.setSort(sort === i + 1 ? -sort : sort === -i - 1 ? 0 : i + 1)}
          >
            {s}
            {Math.abs(sort) === i + 1 ? (
              <Icon name={sort > 0 ? "down" : "up"} size={14} />
            ) : (
              !i && <Icon name="arrow" size={14} />
            )}
            {i === 2 && (
              <span
                className="resize"
                data-testid="queue-resize-status"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => {
                  const el = e.currentTarget,
                    start = e.clientX,
                    initial = el.parentElement!.getBoundingClientRect().width;
                  el.setPointerCapture(e.pointerId);
                  el.onpointermove = (ev) =>
                    setWidth(Math.min(270, Math.max(90, initial + ev.clientX - start)));
                  el.onlostpointercapture = () => {
                    el.onpointermove = null;
                  };
                }}
              />
            )}
          </button>
        ))}
      </div>
      <div id="list">
        {rows.map((r) => {
          const type = r.torrent
            ? "torrent"
            : r.fileName.toLowerCase().split(".").pop()?.slice(0, 4) || "file";
          const movable = !!r.rank && canDrag;
          return (
            <div
              key={r.id}
              data-testid={"queue-row-" + r.id}
              className={
                "grid row" +
                (selected === r ? " selected" : "") +
                (r.selected ? " marked" : "") +
                (target === r.id
                  ? r.kind === "down"
                    ? " target swapTarget"
                    : (d.waiting.find((x) => x.id === dragged.current)?.rank ?? 0) < r.rank
                      ? " target after"
                      : " target"
                  : "")
              }
              draggable={movable}
              onContextMenu={(e) => more(d, r, e)}
              onClick={(e) => {
                if (e.ctrlKey && !(e.target as Element).closest(".actions,.rank"))
                  void d.page.setItemSelected(r.id, !r.selected);
                if (!(e.target as Element).closest(".actions")) setFocus(r.id);
              }}
              onDoubleClick={(e) => {
                if (!(e.target as Element).closest(".actions")) d.setPanel(true);
              }}
              onDragStart={(e) => {
                dragged.current = r.id;
                e.dataTransfer.setData("application/x-voodoo-row", r.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (
                  canDrag &&
                  dragged.current &&
                  dragged.current !== r.id &&
                  (r.rank || r.kind === "down")
                ) {
                  e.preventDefault();
                  setTarget(r.id);
                }
              }}
              onDragEnd={stop}
              onDrop={(e) => {
                e.preventDefault();
                const src = d.waiting.find((x) => x.id === dragged.current);
                stop();
                if (!src || !canDrag || src.id === r.id) return;
                if (r.rank) d.move(src, r.rank);
                if (r.kind === "down") d.start(src, r);
              }}
            >
              <span className="rank">
                {r.rank ? (
                  <button
                    title={t("Порядок загрузки", "Queue position")}
                    onClick={(e) => more(d, r, e)}
                  >
                    <Icon name="grip" size={14} />
                    {r.rank}
                  </button>
                ) : r.kind === "down" ? (
                  <Icon name="bolt" size={16} />
                ) : null}
              </span>
              <button className="filename" title={r.fileName}>
                <span className={"file " + type}>
                  {r.torrent ? <Icon name="peers" /> : type.toUpperCase()}
                </span>
                {r.selected && <Icon name="tick" size={15} />}
                <strong>{r.fileName}</strong>
              </button>
              <span>{r.totalSize}</span>
              <Status d={d} r={r} />
              <span className={"meter " + r.kind}>
                <span className="bar">
                  <span style={{ width: r.progress + "%" }} />
                </span>
                {Math.round(r.progress)}%
              </span>
              <span className={"rate " + r.kind}>{r.kind === "down" ? r.speed : "—"}</span>
              <span>{r.kind === "down" ? r.eta : "—"}</span>
              <div className="actions">
                <Action d={d} r={r} />
                <MenuButton d={d} r={r} />
              </div>
            </div>
          );
        })}
        {!rows.length && (
          <div className="empty">
            <img src={mark} alt="" />
            <h2>
              {d.items.length
                ? t("Ничего не найдено", "No results")
                : t("Очередь пуста", "No downloads yet")}
            </h2>
            <button className="primary" onClick={d.items.length ? d.reset : d.add}>
              {d.items.length
                ? t("Сбросить фильтры", "Reset filters")
                : t("Добавить загрузку", "Add download")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
