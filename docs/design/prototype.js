// Standalone design study. No network, clipboard, filesystem or native APIs.
const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
let layout = document.body.className;
let plum = (params.get("theme") || layout) === "B";
let en = params.get("lang") === "en";
const t = (ru, eng) => (en ? eng : ru);
const icons = {
  top: "M5 4h14M12 21V9m-6 6 6-6 6 6",
  bottom: "M5 20h14M12 3v12m-6-6 6 6 6-6",
  bolt: "M14 2 4 14h7l-1 8 10-13h-7z",
  grip: "M8 5h.2M16 5h.2M8 12h.2M16 12h.2M8 19h.2M16 19h.2",
  side: "M2 4h20v16H2zM15 4v16",
  search: "M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  bell: "M4 17h16l-2-4V9a6 6 0 0 0-12 0v4zM10 20q2 3 4 0M12 2v1",
  gear: "M10 2h4l.6 2.4 2 .9 2.3-1.1 2.3 3.5-1.7 2 .3 2.2 2.2 1.6-1.3 4-2.7-.2-1.6 1.3-.1 2.7-4.3.8-1.3-2.5-2-.7-2.2 1.4-3-3.1L5 15l-.8-2.2-2.3-1 .9-4.2 2.7-.2 1.4-1.6-.3-2.5z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  min: "M5 12h14",
  max: "M5 5h14v14H5z",
  close: "M6 6l12 12M6 18 18 6",
  plus: "M12 4v16M4 12h16",
  down: "M12 3v17m-7-7 7 7 7-7",
  up: "M12 21V4m-7 7 7-7 7 7",
  pause: "M8 5v14M16 5v14",
  play: "M7 4v16l12-8z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  tick: "M5 12l5 5L20 6",
  done: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3 3 6-6",
  all: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z",
  error: "M12 8v5m0 3v.2M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0",
  folder: "M3 19V5h7l2 2h9v12zM3 10h18",
  more: "M5 12h.2M12 12h.2M19 12h.2",
  link: "M10 14l4-4M7 10l-3 3a5 5 0 0 0 7 7l3-3m-4-10 3-3a5 5 0 0 1 7 7l-3 3",
  peers:
    "M12 7v5m-6 4 6-4 6 4M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0M8 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0M22 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  disk: "M3 14l2-9h14l2 9v5H3zM3 14h18m-4 2.5h.2M7 16.5h3",
  retry: "M3 5v6h6M3 11a9 9 0 1 1 2 7",
  collapse: "M2 4h20v16H2zM9 4v16",
  arrow: "M8 10l4 4 4-4",
  speed: "M3 18a10 10 0 1 1 18 0zM12 15l5-6",
  list: "M4 5h16M4 12h16M4 19h16",
  file: "M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h4",
  palette: "M21 11a9 9 0 1 0-9 10c6 0-2-7 5-7q4 0 4-3M7 11h.3M10 7h.3M15 8h.3",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.3",
  theme: "M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18M12 3v18M15 4v16m3-14v12",
};
const icon = (name, size = 18) =>
  `<svg width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${["more", "grip"].includes(name) ? 3.5 : name === "pause" ? 2.8 : 1.75}" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
const button = (go, ic, label, cls = "", hide = false) =>
  `<button data-go="${go}" title="${label}" aria-label="${label}" class="${cls}">${ic ? icon(ic) : ""}${hide ? "" : label}</button>`;

const series = [
  [
    "Blender Studio — Spring",
    "torrent",
    "12.4",
    68,
    "down",
    18.4,
    "03:41",
    "torrent",
  ],
  [
    "Fedora-Workstation-Live.iso",
    "iso",
    "2.1",
    41,
    "down",
    6.2,
    "03:25",
    "https",
  ],
  ["Godot_v4.4_win64.zip", "zip", "0.1", 76, "pause", 0, "", "https"],
  ["Inter Variable.zip", "zip", "0.03", 0, "clock", 0, "", "https"],
  ["Sintel — 4K.mkv", "mkv", "4.8", 100, "up", 1.8, "", "torrent"],
  ["Textures · Forest Floor.7z", "7z", "1.6", 32, "error", 0, "", "https"],
  ["VLC-3.0.21-win64.exe", "exe", "0.042", 100, "done", 0, "", "https"],
  ["Krita 5.2.9.appimage", "app", "0.31", 100, "done", 0, "", "https"],
  ["Big Buck Bunny.mp4", "mp4", "0.85", 0, "clock", 0, "", "torrent"],
  ["Inkscape-1.4.2-x64.exe", "exe", "0.094", 0, "clock", 0, "", "https"],
];
const filters = [
  "all",
  "down",
  "clock",
  "pause",
  "up",
  "done",
  "error",
  "peers",
  "link",
];
const words = () => [
  t("Все загрузки", "Downloads"),
  t("Загружаются", "Downloading"),
  t("В очереди", "Queued"),
  t("На паузе", "Paused"),
  t("Раздаются", "Seeding"),
  t("Готовые", "Completed"),
  t("Ошибки", "Errors"),
  t("Торренты", "Torrents"),
  t("По ссылке", "Direct links"),
];
const stat = () => ({
  down: t("Загрузка", "Downloading"),
  pause: t("На паузе", "Paused"),
  clock: t("В очереди", "Queued"),
  up: t("Раздача", "Seeding"),
  done: t("Готово", "Completed"),
  error: t("Нет места", "Disk full"),
});
const count = params.has("count")
  ? Math.min(1000, Math.max(0, +params.get("count")))
  : 10;
const data = Array.from({ length: count }, (_, i) => {
  const [name, type, gb, pc, state, speed, eta, source] = series[i % 10];
  return {
    id: i,
    name: (i > 9 ? i + 1 + " · " : "") + name,
    type,
    gb,
    pc,
    state,
    speed,
    eta,
    source,
  };
});
if (params.has("long") && data.length)
  data[0].name =
    "Архив проекта — исходные материалы и экспорт финального монтажа 2026 — архив со всеми дополнениями.zip";
let selected = data[0],
  filter = "all",
  sort = 0,
  reverse = false,
  tab = 0,
  collapsed = false;
const fits = (row, f) =>
  f === "all" ||
  row.state === f ||
  (f === "peers" && row.source === "torrent") ||
  (f === "link" && row.source === "https");
const fmt = (v) =>
  Number(v).toLocaleString(en ? "en-US" : "ru-RU", {
    maximumFractionDigits: 2,
  });
const bytes = (v) =>
  v < 1
    ? fmt(Math.round(v * 1024)) + t(" МБ", " MB")
    : fmt(v) + t(" ГБ", " GB");
const rate = (v) => fmt(v) + t(" МБ/с", " MB/s");
const text = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const doll = '<img class="doll" src="doll.svg" alt="">';
const filtersUI = (items) =>
  items
    .map((f) => {
      const label = words()[filters.indexOf(f)];
      return `<button data-go="filter:${f}" title="${label}" aria-pressed="${filter === f}">${icon(f)}<span>${label}</span><small>${data.filter((r) => fits(r, f)).length}</small></button>`;
    })
    .join("");
const sizeInfo = () =>
  `<div class="space">${icon("disk")} D: <b>124 ${t("ГБ свободно", "GB free")}</b><div class="bar"><span style="width:76%"></span></div></div>`;
const file = (r) =>
  `<span class="file ${r.type}">${r.type === "torrent" ? icon("peers", 23) : r.type.toUpperCase()}</span>`;
const status = (r) =>
  `<span class="status ${r.state}">${icon(r.state, 15)}${stat()[r.state]}</span>`;
const progress = (r) =>
  `<span class="meter ${r.state}"><span class="bar"><span style="width:${r.pc}%"></span></span>${r.pc}%</span>`;
const action = (r) =>
  ({
    down: "pause",
    up: "pause",
    pause: "play",
    done: "folder",
    clock: "play",
    error: "retry",
  })[r.state];
const actionName = (r) =>
  ({
    down: t("Приостановить", "Pause"),
    up: t("Остановить раздачу", "Stop seeding"),
    pause: t("Продолжить", "Resume"),
    done: t("В папке", "Show in folder"),
    clock: t("Скачать сейчас", "Download now"),
    error: t("Сменить папку", "Change folder"),
  })[r.state];
const mark = ["1", "2", "3"].includes(params.get("mark"))
  ? params.get("mark")
  : "1";
const brandSrc = "mark-" + mark + ".svg";
$(".brand img").src = brandSrc;
$(".brand img:last-child").src = "type-" + mark + ".svg";
let openPanel = layout === "B" || params.get("drawer") === "1",
  limit = 2,
  stopped = false,
  drag = null;
const pending = (r) => r.state === "clock",
  active = (r) => r.state === "down";
const eligible = (r) => active(r) || pending(r);
const waiting = () => data.filter(pending);
const canMove = () =>
  !sort && !$("#query").value && ["all", "clock"].includes(filter);
const at = (id) => data.find((x) => x.id === +id);
const pop = $("#pop");
let toastTimer;
function notice(msg) {
  $("#message").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#message").textContent = ""), 3500);
}
function order() {
  const tier = (r) => (active(r) ? 0 : pending(r) ? 1 : 2);
  data.sort((a, b) => tier(a) - tier(b));
}
function run(r) {
  r.state = "down";
  if (!r.speed) r.speed = 3.2;
}
function fillSlots() {
  order();
  if (stopped) return;
  let free = limit - data.filter(active).length;
  for (const x of waiting().slice(0, Math.max(0, free))) run(x);
}
function move(r, index) {
  if (!pending(r)) return;
  const q = waiting();
  const old = q.indexOf(r);
  index = Math.max(0, Math.min(index, q.length - 1));
  data.splice(data.indexOf(r), 1);
  data.splice(data.filter(active).length + index, 0, r);
  selected = r;
  if (index !== old)
    notice(t("Позиция в очереди: ", "Queue position: ") + (index + 1));
}
function now(r, confirmed = false, replaceId) {
  if (stopped) {
    notice(t("Сначала возобновите очередь", "Resume the queue first"));
    return;
  }
  const victim = at(replaceId) ?? data.filter(active).at(-1);
  if (data.filter(active).length >= limit) {
    if (!confirmed)
      return modal(
        t("Скачать сейчас?", "Download now?"),
        "<p><b>" +
          text(r.name) +
          "</b></p><p>" +
          t(
            "Все места заняты. Вернуть в начало очереди ",
            "All slots are busy. Move this download back to the front of the queue: ",
          ) +
          "<b>" +
          text(victim.name) +
          "</b>?</p><small>" +
          t(
            "Прогресс сохранится. Загрузка продолжится при первом свободном месте.",
            "Progress is kept. It resumes when a slot opens.",
          ) +
          "</small>",
        button("close", "", t("Отмена", "Cancel")) +
          (pending(r)
            ? button("first:" + r.id, "up", t("Следующим", "Next"), "secondary")
            : "") +
          button(
            "force:" + r.id + ":" + victim.id,
            "play",
            t("Сейчас", "Now"),
            "primary",
          ),
      );
    victim.state = "clock";
  }
  run(r);
  selected = r;
  order();
}
function ctx(r, x, y) {
  const idx = waiting().indexOf(r);
  const items = [button("info:" + r.id, "info", t("Свойства", "Details"))];
  if (pending(r) || (r.state === "pause" && r.pc < 100)) {
    if (!stopped)
      items.push(
        button("now:" + r.id, "bolt", t("Скачать сейчас", "Download now")),
      );
    if (pending(r)) {
      items.push(button("hold:" + r.id, "pause", t("Приостановить", "Pause")));
      if (idx > 0)
        items.push(
          button(
            "first:" + r.id,
            "top",
            t("В начало очереди", "First in queue"),
          ),
          button("earlier:" + r.id, "up", t("Выше", "Move up")),
        );
      if (idx < waiting().length - 1)
        items.push(
          button("later:" + r.id, "down", t("Ниже", "Move down")),
          button(
            "last:" + r.id,
            "bottom",
            t("В конец очереди", "Last in queue"),
          ),
        );
    } else
      items.push(
        button(
          "resume:" + r.id,
          "play",
          t("Вернуть в очередь", "Return to queue"),
        ),
      );
  } else if (!stopped || !["down", "up", "pause"].includes(r.state))
    items.push(button("act:" + r.id, action(r), actionName(r)));
  if (active(r) && !stopped)
    items.push(
      button("defer:" + r.id, "clock", t("В конец очереди", "Send to back")),
    );
  pop.innerHTML = items.join("");
  pop.hidden = false;
  pop.style.top =
    Math.max(5, Math.min(y, innerHeight - pop.offsetHeight - 8)) + "px";
  pop.style.left =
    Math.max(5, Math.min(x, innerWidth - pop.offsetWidth - 8)) + "px";
  pop.querySelector("button").focus({ preventScroll: true });
}
function grip(r) {
  const enabled = pending(r) && canMove();
  const title = pending(r)
    ? enabled
      ? t(
          "Перетащите для смены очереди · Alt + ↑ ↓",
          "Drag to reorder · Alt + ↑ ↓",
        )
      : t("Верните порядок очереди", "Restore queue order")
    : "";
  return (
    '<span class="rank" title="' +
    title +
    '">' +
    (pending(r)
      ? '<button data-go="menu:' +
        r.id +
        '" aria-label="' +
        title +
        '">' +
        icon("grip", 13) +
        r.rank +
        "</button>"
      : active(r)
        ? icon("bolt", 16)
        : "") +
    "</span>"
  );
}
function railArt() {
  return '<div class="sigil"><img src="' + brandSrc + '" alt=""></div>';
}
function bindDrag() {
  const list = $("#list");
  function reset() {
    drag = null;
    list
      .querySelectorAll(".target,.moving,.after")
      .forEach((el) => el.classList.remove("target", "moving", "after"));
  }
  list.addEventListener("dragstart", (e) => {
    const row = e.target.closest(".row");
    if (!row || !canMove() || !pending(at(row.dataset.id))) {
      e.preventDefault();
      return;
    }
    drag = at(row.dataset.id);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", String(drag.id));
    row.classList.add("moving");
  });
  list.addEventListener("dragover", (e) => {
    if (!drag) return;
    const row = e.target.closest(".row");
    list
      .querySelectorAll(".target,.after")
      .forEach((n) => n.classList.remove("target", "after"));
    if (!row) return;
    const r = at(row.dataset.id);
    if (!eligible(r) || r === drag) return;
    e.preventDefault();
    row.classList.add("target");
    if (pending(r) && data.indexOf(r) > data.indexOf(drag))
      row.classList.add("after");
  });
  list.addEventListener("drop", (e) => {
    if (!drag) return;
    e.preventDefault();
    const r = at(e.target.closest(".row")?.dataset.id);
    const src = drag;
    reset();
    if (!r || !eligible(r) || r === src || !canMove()) return;
    if (active(r) && !stopped) now(src, false, r.id);
    else move(src, active(r) ? 0 : waiting().indexOf(r));
    render();
  });
  list.addEventListener("dragend", reset);
}

const rows = () => {
  waiting().forEach((r, i) => (r.rank = i + 1));
  const q = $("#query").value.toLowerCase();
  let list = data.filter(
    (r) => fits(r, filter) && r.name.toLowerCase().includes(q),
  );
  const key = ["", "name", "gb", "state", "pc", "speed", "eta"][sort];
  if (sort)
    list.sort(
      (a, b) =>
        (reverse ? -1 : 1) *
        (key === "gb" || typeof a[key] === "number"
          ? a[key] - b[key]
          : a[key].localeCompare(b[key])),
    );
  if (!list.includes(selected)) selected = list[0];
  $("#columns").innerHTML =
    '<span class="rank">№</span>' +
    [
      t("Имя", "Name"),
      t("Размер", "Size"),
      t("Статус", "Status"),
      t("Прогресс", "Progress"),
      t("Скорость", "Speed"),
      t("Осталось", "Time left"),
    ]
      .map(
        (s, i) =>
          `<button data-go="sort:${i + 1}">${s}${sort === i + 1 ? icon(reverse ? "up" : "down", 13) : i === 0 ? icon("arrow", 15) : ""}</button>`,
      )
      .join("");
  $("#list").innerHTML =
    list
      .map(
        (
          r,
        ) => `<div class="grid row ${selected === r ? "selected" : ""}" data-id="${r.id}" draggable="${pending(r) && canMove()}">${grip(r)}
 <button class="filename" title="${text(r.name)}" data-go="select:${r.id}">${file(r)}<strong>${text(r.name)}</strong></button>
 <span>${bytes(r.gb)}</span>${status(r)}${progress(r)}
 <span class="rate ${r.state}">${r.speed && ["down", "up"].includes(r.state) ? (r.state === "up" ? "↑ " : "") + rate(r.speed) : "—"}</span>
 <span>${(r.state === "down" && r.eta) || "—"}</span>
 <div class="actions">${button("act:" + r.id, action(r), actionName(r), "", true)}${button("menu:" + r.id, "more", t("Действия", "Actions"), "", true)}</div>
 </div>`,
      )
      .join("") ||
    `<div class="empty">${doll}<h2>${data.length ? t("Ничего не найдено", "No results") : t("Очередь пуста", "No downloads yet")}</h2>${data.length ? button("reset", "retry", t("Сбросить фильтры", "Reset filters")) : button("add", "plus", t("Добавить загрузку", "Add download"), "primary")}</div>`;
  inspect();
};

function inspect() {
  const r = selected,
    show = !!r && openPanel;
  document.body.classList.toggle("withPanel", show);
  $("#inspector").hidden = !show;
  const toggle = $('[data-go="drawer"]');
  toggle.disabled = !r;
  toggle.setAttribute("aria-pressed", String(show));
  $("#orderReset").hidden =
    !sort && !$("#query").value && ["all", "clock"].includes(filter);
  if (!show) return;
  const torr = r.source === "torrent",
    pos = waiting().indexOf(r);
  const details = [
    [
      t("Получено", "Downloaded"),
      bytes((+r.gb * r.pc) / 100) + " / " + bytes(r.gb),
    ],
    [t("Источник", "Source"), torr ? "BitTorrent" : "HTTPS"],
    [
      t("Скорость", "Speed"),
      r.speed && ["down", "up"].includes(r.state) ? rate(r.speed) : "—",
    ],
    [t("Осталось", "Time left"), (active(r) && r.eta) || "—"],
    ...(torr ? [[t("Сиды / пиры", "Seeds / peers"), "24 / 8"]] : []),
    [
      t("Папка", "Folder"),
      r.state === "error" ? "E:&#92;Art" : "D:&#92;Downloads",
    ],
  ];
  const id = r.id;
  const stateAction = button(
    "act:" + id,
    action(r),
    pending(r) ? t("Скачать сейчас", "Download now") : actionName(r),
    "secondary",
  );
  $("#inspector").innerHTML =
    `<div class="detailTop">${t("Свойства", "Details")}${button("hide", "close", t("Закрыть", "Close"), "", true)}</div>
 <div class="detailHero"><div class="dial ${r.state}" style="--pct:${r.pc}%"><b>${r.pc}%</b></div></div>
 <h3>${text(r.name)}</h3>${status(r)}
 <dl>${details.map(([k, v]) => "<dt>" + k + "</dt><dd>" + v + "</dd>").join("")}</dl>
 ${pending(r) ? '<div class="position">' + t("В очереди: ", "Queue: ") + (pos + 1) + " / " + waiting().length + "<div>" + ["first", "earlier", "later", "last"].map((k, i) => button(k + ":" + id, ["top", "up", "down", "bottom"][i], [t("В начало", "First"), t("Выше", "Up"), t("Ниже", "Down"), t("В конец", "Last")][i], "secondary", true)).join("") + "</div></div>" : ""}
 <div class="detailButtons">${stopped && r.state !== "done" && r.state !== "error" ? button("pauseAll", "play", t("Возобновить очередь", "Resume queue"), "secondary") : stateAction}${button("menu:" + id, "more", t("Действия", "Actions"), "secondary", true)}</div>`;
}

function render() {
  document.documentElement.lang = en ? "en" : "ru";
  document.body.className =
    layout + (plum ? " plum" : "") + (collapsed ? " slim" : "");
  $("#query").placeholder = t("Поиск загрузок", "Search downloads");
  document.querySelectorAll("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon);
    if (el.dataset.go)
      el.title = el.ariaLabel =
        el.dataset.go === "settings"
          ? t("Настройки", "Settings")
          : t("Доступно обновление", "Update available");
  });
  $("#rail").innerHTML =
    button("add", "plus", t("Добавить", "Add download"), "primary", collapsed) +
    "<nav>" +
    filtersUI(filters.slice(0, 7)) +
    "</nav><nav>" +
    filtersUI(filters.slice(7)) +
    '</nav><div class="art">' +
    railArt() +
    "</div>" +
    sizeInfo();
  const paused = stopped;
  $(".toolbar").innerHTML =
    (layout === "A"
      ? button(
          "collapse",
          "collapse",
          t("Боковая панель", "Sidebar"),
          "",
          true,
        ) +
        "<h1>" +
        words()[filters.indexOf(filter)] +
        "</h1>"
      : button("add", "plus", t("Добавить", "Add download"), "primary") +
        button("links", "link", t("Список ссылок", "Link list")) +
        button("torrent", "peers", t("Торрент", "Torrent"))) +
    '<div class="spacer"></div>' +
    '<button id="orderReset" data-go="resetOrder">' +
    icon("retry") +
    t("Порядок очереди", "Queue order") +
    "</button>" +
    '<label class="slots">' +
    t("Одновременно", "Parallel") +
    '<select id="slots">' +
    [1, 2, 3, 4, 5]
      .map(
        (i) =>
          "<option " + (i === limit ? "selected" : "") + ">" + i + "</option>",
      )
      .join("") +
    "</select></label>" +
    button("drawer", "side", t("Свойства", "Details"), "secondary") +
    button(
      "pauseAll",
      paused ? "play" : "pause",
      paused
        ? t("Продолжить все", "Resume all")
        : t("Пауза для всех", "Pause all"),
      "secondary",
    ) +
    button(
      "folder",
      "folder",
      t("Папка загрузок", "Downloads folder"),
      "secondary",
      true,
    );
  $("#tabs").innerHTML = filtersUI(filters.slice(0, 7));
  rows();
  const sum = (state) =>
    data.reduce((v, r) => v + (r.state === state ? r.speed : 0), 0);
  $("footer").innerHTML =
    `<span class="down">${icon("down", 16)}${rate(sum("down"))}</span><span class="up">${icon("up", 16)}${rate(sum("up"))}</span>
 ${button("settings", "speed", t("Без лимита", "Unlimited"))}
 <div class="spacer"></div><span class="hint">${t("Макет", "Preview")}</span>
 ${button("layout", "collapse", layout === "A" ? t("A · Панель", "A · Sidebar") : t("B · Вкладки", "B · Tabs"))}
 ${button("theme", "palette", plum ? t("Слива", "Plum") : t("Нефрит", "Jade"))}
 ${button("language", "", en ? "EN" : "RU")}`;
}

const dlg = $("dialog");
const dest = () =>
  `<label>${t("Сохранить в", "Save to")}<select id="dir"><option>D:&#92;Downloads</option><option>C:&#92;Downloads</option></select></label>`;
function modal(title, body, actions = "") {
  dlg.innerHTML = `<div class="modalTitle"><h2 id="modalName">${title}</h2>${button("close", "close", t("Закрыть", "Close"), "", true)}</div><div class="form">${body}</div><div class="bottom">${actions || button("close", "", t("Закрыть", "Close"), "secondary")}</div>`;
  if (!dlg.open) dlg.showModal();
}
function add(which) {
  tab = which;
  const tabs = [
    t("Ссылка / magnet", "Link / magnet"),
    t("Список", "List"),
    t("Торрент", "Torrent"),
  ];
  const fields = [
    `<label>URL<input id="url" type="text" value="https://download.blender.org/demo/Spring.zip"></label><label>${t("Имя файла", "File name")}<input id="name" value="Spring.zip"></label>`,
    `<label>${t("Одна ссылка в строке", "One link per line")}<textarea id="links" rows="4">https://example.org/Forest.zip\nhttps://example.org/Sky.zip</textarea></label>`,
    `<label>${t("Торрент-файл", "Torrent file")}<select id="tor"><option>Spring.torrent</option><option>Sintel.torrent</option></select></label>
 <div class="files">${["Film.mkv", "Subtitles.srt", "Extras.zip"].map((f, i) => `<label><input type="checkbox" ${i < 2 ? "checked" : ""}>${f}<span class="spacer"></span>${bytes([4.3, 0.001, 8.1][i])}</label>`).join("")}</div>
 <small>${t("В сети BitTorrent ваш IP-адрес виден другим участникам.", "Other BitTorrent peers can see your IP address.")}</small>`,
  ];
  modal(
    t("Новая загрузка", "New download"),
    `<div class="segments">${tabs.map((s, i) => button("addTab:" + i, ["link", "list", "peers"][i], s, tab === i ? "chosen" : "")).join("")}</div>
 ${fields[tab]}${dest()}<small id="note">${t("Свободно 124 ГБ", "124 GB free")}</small>
 <details><summary>${t("Дополнительные параметры", "More options")}</summary><label>${t("Скорость", "Speed")}<select><option>${t("Без лимита", "Unlimited")}</option><option>${rate(5)}</option></select></label></details>`,
    button("enqueue", "clock", t("В очередь", "Queue"), "secondary") +
      button("start", "down", t("Скачать", "Download"), "primary"),
  );
}
function submit(wait) {
  const urls =
    tab === 0
      ? [$("#url").value]
      : tab === 1
        ? $("#links").value.trim().split(/\n+/)
        : [$("#tor").value];
  const fail = (msg) => {
    $("#note").className = "error";
    $("#note").textContent = msg;
  };
  if (tab !== 2 && urls.some((s) => !/^https?:\/\/.+|^magnet:\?xt=.+/i.test(s)))
    return fail(t("Проверьте ссылку", "Check the URL"));
  if (tab === 2 && !$(".files input:checked"))
    return fail(t("Выберите файлы", "Select files"));
  for (const url of urls) {
    const torr = tab === 2 || url.startsWith("magnet:");
    const name = torr
      ? tab === 2
        ? url.replace(".torrent", "")
        : "Magnet"
      : (tab === 0 && $("#name").value) || url.split("/").pop();
    selected = {
      id: data.length,
      name,
      type: torr ? "torrent" : "file",
      gb: 1.5,
      pc: 0,
      state: "clock",
      source: torr ? "torrent" : "https",
      speed: 2,
      eta: "12:48",
    };
    data.push(selected);
    if (!wait) fillSlots();
    else order();
  }
  filter = "all";
  $("#query").value = "";
  sort = 0;
  dlg.close();
  render();
  $(".selected").scrollIntoView({ block: "nearest" });
}

function go(intent) {
  const [op, n] = intent.split(":");
  const r = at(n);
  switch (op) {
    case "close":
      dlg.close();
      return;
    case "language":
      en = !en;
      break;
    case "layout":
      layout = layout === "A" ? "B" : "A";
      openPanel = layout === "B";
      collapsed = false;
      break;
    case "theme":
      plum = !plum;
      break;
    case "collapse":
      collapsed = !collapsed;
      break;
    case "sort":
      if (sort === +n && reverse) {
        sort = 0;
        reverse = false;
      } else {
        reverse = sort === +n;
        sort = +n;
      }
      break;
    case "reset":
      $("#query").value = "";
      filter = "all";
      break;
    case "filter":
      filter = n;
      break;
    case "select":
      selected = r;
      document
        .querySelectorAll(".row.selected")
        .forEach((row) => row.classList.remove("selected"));
      document
        .querySelector('.row[data-id="' + n + '"]')
        ?.classList.add("selected");
      inspect();
      return;
    case "drawer":
      openPanel = !openPanel;
      break;
    case "hide":
      openPanel = false;
      break;
    case "resetOrder":
      sort = 0;
      filter = "all";
      $("#query").value = "";
      break;
    case "slots":
      limit = Number(n);
      if (data.filter(active).length > limit)
        notice(
          t(
            "Новый лимит действует для следующих запусков",
            "New limit applies to future starts",
          ),
        );
      fillSlots();
      break;
    case "first":
    case "earlier":
    case "later":
    case "last": {
      dlg.close();
      const i = waiting().indexOf(r);
      move(
        r,
        op === "first"
          ? 0
          : op === "last"
            ? data.length
            : i + (op === "earlier" ? -1 : 1),
      );
      break;
    }
    case "hold":
      r.state = "pause";
      fillSlots();
      break;
    case "defer":
    case "resume":
      data.splice(data.indexOf(r), 1);
      data.push(r);
      r.state = "clock";
      fillSlots();
      break;
    case "now":
    case "force":
      if (op === "force") dlg.close();
      now(r, op === "force", intent.split(":")[2]);
      break;
    case "pauseAll":
      stopped = !stopped;
      data.forEach((item) => {
        if (stopped && ["down", "up"].includes(item.state)) {
          item.saved = item.state;
          item.state = "pause";
        } else if (!stopped && item.saved) {
          item.state = item.saved;
          delete item.saved;
        }
      });
      fillSlots();
      break;
    case "info":
      selected = r;
      openPanel = true;
      break;
    case "act":
      selected = r;
      if (r.state === "done") return go("folder");
      if (r.state === "error")
        return modal(
          t("На диске E: нет места", "Drive E: is full"),
          "<p>" + text(r.name) + "</p>" + dest(),
          button("fix:" + n, "retry", t("Повторить", "Retry"), "primary"),
        );
      if (stopped) {
        notice(t("Сначала возобновите очередь", "Resume the queue first"));
        return;
      }
      if (pending(r) || (r.state === "pause" && r.pc < 100)) now(r);
      else if (r.state === "pause") r.state = "up";
      else {
        r.state = "pause";
        fillSlots();
      }
      break;
    case "fix":
      dlg.close();
      r.state = "clock";
      fillSlots();
      break;
    case "folder":
      return modal(
        t("Папка загрузок", "Downloads folder"),
        "<p>D:&#92;Downloads</p><small>" +
          t(
            "В макете проводник не открывается.",
            "This preview does not open the file manager.",
          ) +
          "</small>",
      );
    case "add":
      return add(0);
    case "links":
      return add(1);
    case "torrent":
      return add(2);
    case "addTab":
      return add(+n);
    case "start":
    case "enqueue":
      return submit(op === "enqueue");
    case "updates":
      return modal(
        t("Доступно обновление", "Update available"),
        "<h3>Voodoo Loader 0.3.0</h3><p>" +
          t(
            "Пример уведомления. Установлена версия 0.2.0.",
            "Sample notification. Installed version: 0.2.0.",
          ) +
          "</p>",
        button("close", "", t("Позже", "Later")) +
          button("close", "down", t("Скачать", "Download"), "primary"),
      );
    case "settings":
      return modal(
        t("Настройки", "Settings"),
        `<label>${t("Язык", "Language")}<select id="lang"><option>Русский</option><option ${en ? "selected" : ""}>English</option></select></label>${dest()}<label>${t("Лимит скорости", "Speed limit")}<select><option>${t("Без лимита", "Unlimited")}</option><option>${rate(5)}</option></select></label><label class="inline"><input type="checkbox" checked>${t("Сообщать о новых версиях", "Notify me about updates")}</label>`,
        button("save", "tick", t("Сохранить", "Save"), "primary"),
      );
    case "save":
      en = $("#lang").selectedIndex === 1;
      dlg.close();
      break;
  }
  render();
}
document.addEventListener("click", (e) => {
  const hit = e.target.closest("[data-go]");
  pop.hidden = true;
  if (hit?.dataset.go.startsWith("menu:")) {
    const r = at(hit.dataset.go.split(":")[1]),
      rect = hit.getBoundingClientRect();
    selected = r;
    rows();
    ctx(r, rect.right - 216, rect.bottom);
  } else if (hit) go(hit.dataset.go);
  else if (e.target.closest(".row"))
    go("select:" + e.target.closest(".row").dataset.id);
});
$("#query").oninput = rows;
document.addEventListener("keydown", (e) => {
  if (dlg.open) return;
  if (e.ctrlKey && ["KeyK", "KeyN"].includes(e.code)) {
    e.preventDefault();
    if (e.code === "KeyK") $("#query").focus();
    else add(0);
  }
  if (e.key === "Escape") {
    if (!pop.hidden) pop.hidden = true;
    else if (openPanel) go("hide");
    else go("reset");
  }
  if (
    e.altKey &&
    selected &&
    pending(selected) &&
    canMove() &&
    ["ArrowUp", "ArrowDown"].includes(e.key)
  ) {
    e.preventDefault();
    const up = e.key === "ArrowUp";
    go(
      (e.shiftKey ? (up ? "first" : "last") : up ? "earlier" : "later") +
        ":" +
        selected.id,
    );
    $(".selected .filename").focus();
  }
});
bindDrag();
document.addEventListener("change", (e) => {
  if (e.target.id === "slots") go("slots:" + e.target.value);
});
$("#list").addEventListener("contextmenu", (e) => {
  const hit = e.target.closest(".row");
  if (hit) {
    e.preventDefault();
    selected = at(hit.dataset.id);
    rows();
    ctx(selected, e.clientX, e.clientY);
  }
});
$("#list").addEventListener("dblclick", (e) => {
  const hit = e.target.closest(".row");
  if (hit && !e.target.closest(".actions,.rank")) go("info:" + hit.dataset.id);
});
order();
render();
if (params.get("view")) go(params.get("view"));
