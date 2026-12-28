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
export type SymbolName = keyof typeof icons;
export function Icon({ name, size = 18 }: { name: SymbolName; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" || name === "grip" ? 3.5 : name === "pause" ? 2.8 : 1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={icons[name]} />
    </svg>
  );
}
