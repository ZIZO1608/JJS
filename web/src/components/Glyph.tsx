/**
 * Line icons for everything that used to be an emoji. They take the text colour (currentColor)
 * and the text size (1em), so `<G n="bell" />` inside a button or chip just fits.
 * Drawn on a 24px grid, 1.8 stroke, round caps: the same style as the menu icons in Icon.tsx.
 */
const D = {
  check: "M5 12.5l4.5 4.5L19 7.5",
  x: "M6 6l12 12M18 6L6 18",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  "bell-off": "M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H8M10 20.5a2 2 0 0 0 4 0M4 4l16 16",
  scooter: "M6 18.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM18 18.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.5 16h6l2-7h-3M16.5 9 18 16M3 11h6l1 2.5M13 5h3",
  bag: "M5 8h14l-1 12H6zM9 8V6.5a3 3 0 0 1 6 0V8",
  store: "M4 10v10h16V10M3 6.5 5 3h14l2 3.5a2.5 2.5 0 0 1-4.5 1.5 2.5 2.5 0 0 1-4.5 0 2.5 2.5 0 0 1-4.5 0A2.5 2.5 0 0 1 3 6.5zM10 20v-5h4v5",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0",
  walk: "M13 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM9 21l2.5-6.5L14 17v4M10 11l1.5-3.5 3 1.5 2 3M11.5 7.5 8 9.5 7 13",
  cash: "M3 7h18v10H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM6.5 10v4M17.5 10v4",
  coins: "M9 10c3.3 0 6-1.1 6-2.5S12.3 5 9 5 3 6.1 3 7.5 5.7 10 9 10zM3 7.5v4C3 12.9 5.7 14 9 14M3 11.5v4C3 16.9 5.7 18 9 18M15 14c3.3 0 6-1.1 6-2.5S18.3 9 15 9s-6 1.1-6 2.5S11.7 14 15 14zM9 11.5v5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-5",
  card: "M3 6h18v12H3zM3 10h18M7 15h4",
  mobile: "M7 2.5h10v19H7zM11 18.5h2",
  book: "M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  percent: "M19 5 5 19M7 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
  gift: "M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-1-3-5-4-5-1.5S10 7 12 7zM12 7c1-3 5-4 5-1.5S14 7 12 7z",
  sparkle: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  party: "M4 20l4.5-12 7.5 7.5zM8.5 8 16 15.5M14 4c0 2 1 3 3 3M20 9.5c-1.5 0-2.5.5-3 2M18 3.5h.01M21 6h.01M11 4h.01",
  lock: "M5 11h14v10H5zM8 11V7.5a4 4 0 0 1 8 0V11M12 15v2",
  key: "M15 9a3 3 0 1 0 0-.01M12.9 11.1 4 20M7 17l2 2M9.5 14.5l2 2",
  printer: "M6 9V3h12v6M6 17H4v-7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7h-2M7 14h10v7H7z",
  receipt: "M5 3h14v18l-2.3-1.5L14.3 21 12 19.5 9.7 21l-2.4-1.5L5 21zM9 8h6M9 12h6M9 16h3",
  pencil: "M15 4.5l4.5 4.5L8 20.5H3.5V16zM12.5 7l4.5 4.5",
  note: "M5 3h10l4 4v14H5zM14 3v5h5M8.5 12.5h7M8.5 16.5h5",
  chat: "M4 19.5l1.3-4A7.5 7.5 0 1 1 8.5 18.7zM9 11h.01M12 11h.01M15 11h.01",
  pin: "M12 21s7-6 7-11.5a7 7 0 0 0-14 0C5 15 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  refresh: "M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4",
  alert: "M12 3.5 2.5 20h19zM12 10v4.5M12 17.5h.01",
  star: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01",
  search: "M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4.5-4.5",
  basket: "M3 10h18l-2 10H5zM7.5 10 11 4M16.5 10 13 4M9 14v3M15 14v3M12 14v3",
  cart: "M3 4h2l2.5 11h11L21 7H6.2M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2z",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
  undo: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  redo: "M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13",
  handshake: "M11 17l2 2a1.4 1.4 0 0 0 2-2M13 15l2.5 2.5a1.4 1.4 0 0 0 2-2l-3.5-3.5M8 7l-5 5 6 6 1.5-1.5M21 12l-5-5-3 1-3 3a1.4 1.4 0 0 0 2 2l2.5-1.5L18 15",
  map: "M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5zM9 4v13.5M15 6.5V20",
  box: "M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9",
  phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z",
  link: "M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1",
  wifi: "M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01",
  share: "M12 15V3.5M7.5 8 12 3.5 16.5 8M5 12v8h14v-8",
  download: "M12 3.5V15M7.5 10.5 12 15l4.5-4.5M5 19.5h14",
  install: "M7 2.5h10v19H7zM12 7v7M9.5 11.5 12 14l2.5-2.5M11 18.5h2",
  monitor: "M3 4h18v12H3zM8 20h8M12 16v4",
  laptop: "M5 5h14v10H5zM2.5 19h19l-2-4h-15z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 13.5v-3l-2.2-.6-.6-1.4 1.1-2-2.1-2.1-2 1.1-1.4-.6L11.2 2.7h-3l-.6 2.2-1.4.6-2-1.1L2.1 6.5l1.1 2-.6 1.4-2.2.6v3l2.2.6.6 1.4-1.1 2 2.1 2.1 2-1.1 1.4.6.6 2.2h3l.6-2.2 1.4-.6 2 1.1 2.1-2.1-1.1-2 .6-1.4z",
  compass: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z",
  thumb: "M7 10v10H4V10zM7 10l4-7a2 2 0 0 1 2.5 2.5L12.5 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7",
  tap: "M9 11V5a1.5 1.5 0 0 1 3 0v5.5M12 10V8.5a1.5 1.5 0 0 1 3 0V11M15 10a1.5 1.5 0 0 1 3 0v4.5a6.5 6.5 0 0 1-6.5 6.5h-.5a6 6 0 0 1-4.6-2.2L4 15.5a1.5 1.5 0 0 1 2.3-1.9L9 16",
  eye: "M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H4.5v1.5A3.5 3.5 0 0 0 8 11M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11M12 13v4M8.5 20.5h7M9.5 17h5v3.5h-5z",
  pause: "M8 5v14M16 5v14",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2",
  food: "M3 13h18M4.5 13a7.5 4.5 0 0 1 15 0M3.5 16.5h17M5 16.5l1 3h12l1-3M7 9.5l.01.01M12 8.5l.01.01M16.5 9.5l.01.01",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  file: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h6M9 17h6",
  "arrow-up": "M12 19.5V5M6 11l6-6 6 6",
  swap: "M7 4 3.5 7.5 7 11M3.5 7.5h17M17 13l3.5 3.5L17 20M20.5 16.5h-17",
  sort: "M8 4v16M4.5 7.5 8 4l3.5 3.5M16 20V4M12.5 16.5 16 20l3.5-3.5",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.6 5.6l12.8 12.8",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  speaker: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11",
  wave: "M7.5 12.5V6a1.5 1.5 0 0 1 3 0v5M10.5 11V4.5a1.5 1.5 0 0 1 3 0V11M13.5 11V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7 6 6 0 0 1-5.2-3l-2-3.6a1.5 1.5 0 0 1 2.6-1.5L7.5 15",
  exchange: "M4 9h13l-3.5-3.5M20 15H7l3.5 3.5",
} as const;

export type GlyphName = keyof typeof D;

export function G({ n, className = "", title }: { n: GlyphName; className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block h-[1.1em] w-[1.1em] shrink-0 align-[-0.18em] ${className}`}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
    >
      {title && <title>{title}</title>}
      <path d={D[n]} />
    </svg>
  );
}

/** A round badge with an icon in it, for list rows and option cards (replaces the big emoji). */
export function GlyphBadge({ n, tone = "brand", className = "" }: { n: GlyphName; tone?: "brand" | "good" | "warn" | "bad" | "mute"; className?: string }) {
  const tones = {
    brand: "bg-brand/10 text-brand",
    good: "bg-good/10 text-good",
    warn: "bg-warn/10 text-warn",
    bad: "bg-bad/10 text-bad",
    mute: "bg-sunken text-muted",
  } as const;
  return (
    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-lg ${tones[tone]} ${className}`} aria-hidden>
      <G n={n} />
    </span>
  );
}
