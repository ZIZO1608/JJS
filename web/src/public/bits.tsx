import type { MenuProduct } from "./menuModel";

export const WaIcon = ({ className = "h-5 w-5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm5.8 14.13c-.24.68-1.42 1.3-1.95 1.34-.5.05-.97.23-3.27-.68-2.77-1.09-4.52-3.92-4.66-4.1-.13-.18-1.1-1.47-1.1-2.8 0-1.34.7-2 .95-2.27.25-.27.54-.34.72-.34h.52c.17 0 .4-.06.62.47.24.55.8 1.9.87 2.04.07.14.11.3.02.48-.09.18-.14.3-.27.46-.14.16-.29.36-.41.48-.14.14-.28.28-.12.56.16.27.7 1.16 1.51 1.88 1.04.93 1.92 1.21 2.19 1.35.27.14.43.11.59-.07.16-.18.68-.79.86-1.07.18-.27.36-.23.61-.14.25.09 1.59.75 1.86.89.27.14.45.2.52.32.07.11.07.66-.17 1.34Z" />
  </svg>
);

/** Small line icons (stroke follows the text colour). */
export const Icon = ({ d, className = "h-4 w-4" }: { d: string; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={d} />
  </svg>
);
export const ICON = {
  phone:
    "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4l3 2",
  pin: "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  insta: "M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4Zm5 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm5.5-9.5h.01",
  fb: "M15 3h-2.5A4.5 4.5 0 0 0 8 7.5V10H5.5v3.5H8V21h3.5v-7.5H14l.5-3.5h-3V7.8c0-.6.4-1 1-1H15V3Z",
  bag: "M6 7h12l1 13H5L6 7Zm3 0V6a3 3 0 0 1 6 0v1",
  close: "M6 6l12 12M18 6 6 18",
  minus: "M5 12h14",
  plus: "M12 5v14M5 12h14",
  back: "M9 5l7 7-7 7",
  check: "M5 12.5l4.5 4.5L19 7.5",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3",
};

/** − qty + : big enough to tap, and the number bumps when it changes. */
export function Stepper({ qty, onChange, tr, min = 0 }: { qty: number; min?: number; onChange: (d: number) => void; tr: (ar: string, en: string) => string }) {
  const btn = "grid h-8 w-8 place-items-center rounded-full bg-surface shadow-sm ring-1 ring-line transition active:scale-90 hover:text-brand disabled:opacity-40";
  return (
    <div className="flex items-center gap-1 rounded-full bg-sunken p-1">
      <button className={btn} aria-label={tr("أنقص", "Less")} disabled={qty <= min} onClick={() => onChange(-1)}>
        <Icon d={qty === 1 && min === 0 ? ICON.trash : ICON.minus} />
      </button>
      <span key={qty} className="pm-pop w-7 text-center font-bold num" aria-live="polite">
        {qty}
      </span>
      <button className={btn} aria-label={tr("زيد", "More")} onClick={() => onChange(1)}>
        <Icon d={ICON.plus} />
      </button>
    </div>
  );
}

/** Photo, or a calm tile with the first letter when there is none. */
export function Thumb({ p, name, className }: { p: MenuProduct; name: string; className: string }) {
  if (p.photo) return <img src={p.photo} alt="" loading="lazy" className={`${className} object-cover outline outline-1 -outline-offset-1 outline-black/5`} />;
  return (
    <div className={`${className} relative grid place-items-center overflow-hidden bg-brand/10 text-brand`}>
      <div className="absolute -end-6 -top-6 h-20 w-20 rounded-full bg-brand/10" />
      <div className="absolute -bottom-8 -start-4 h-16 w-16 rounded-full bg-brand/10" />
      <span className="relative text-3xl font-bold">{name.slice(0, 1)}</span>
    </div>
  );
}
