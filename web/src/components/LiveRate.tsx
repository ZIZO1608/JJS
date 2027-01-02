import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { get, post, RATE_CHANGED } from "../lib/api";
import { useAuth } from "../lib/auth";
import { displayRate, setMoneyDisplay } from "../lib/format";
import { G } from "./Glyph";
import { useI18n } from "../lib/i18n";

interface Current {
  rate: number | null;
  source: "api" | "manual" | null;
  updatedAt: string | null;
  hideUsd: boolean;
  trend?: { rate: number; at: string }[];
}

const EVERY = 5 * 60 * 1000;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

function ago(iso: string | null, tr: (ar: string, en: string) => string) {
  if (!iso) return "";
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return tr("هلق", "just now");
  if (min < 60) return tr(`من ${min} د`, `${min} min ago`);
  const h = Math.round(min / 60);
  if (h < 24) return tr(`من ${h} س`, `${h} h ago`);
  return tr(`من ${Math.round(h / 24)} يوم`, `${Math.round(h / 24)} d ago`);
}

/** A small line of the recent rates; green when the pound got stronger (fewer pounds per dollar). */
function Spark({ points, className = "" }: { points: number[]; className?: string }) {
  if (points.length < 2) return null;
  const w = 120;
  const h = 32;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = hi - lo || 1;
  const xy = points.map((p, i) => [(i / (points.length - 1)) * w, h - 3 - ((p - lo) / span) * (h - 6)] as const);
  const d = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const first = points[0] ?? 0;
  const last = points[points.length - 1] ?? 0;
  const color = last > first ? "rgb(var(--bad))" : "rgb(var(--good))";
  const [lx, ly] = xy[xy.length - 1] ?? [0, 0];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={className} aria-hidden>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity={0.12} />
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={3} fill={color} />
    </svg>
  );
}

/** Live dollar rate at the top of the dashboard: the only place the dollar shows when it's hidden elsewhere. */
export function LiveRate() {
  const { tr, lang } = useI18n();
  const { can } = useAuth();
  const [c, setC] = useState<Current | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const next = await get<Current>("/fx/current");
      setC(next);
      const before = displayRate();
      setMoneyDisplay({ rate: next.rate, hideUsd: next.hideUsd });
      if (before !== next.rate) window.dispatchEvent(new Event(RATE_CHANGED));
    } catch {
      /* offline: keep the last one */
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), EVERY);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  if (!c?.rate) return null;
  const pts = (c.trend ?? []).map((t) => t.rate).filter((r) => r > 0);
  const prev = pts.length >= 2 ? (pts[pts.length - 2] ?? null) : null;
  const diff = prev ? c.rate - prev : 0;
  const pct = prev ? (diff / prev) * 100 : 0;
  const dir = Math.abs(diff) < 1e-9 ? "flat" : diff > 0 ? "up" : "down";
  const arrow = dir === "flat" ? "•" : <G n="arrow-up" className={dir === "down" ? "rotate-180" : ""} />;
  // more pounds per dollar = the pound got weaker (red); fewer = stronger (green)
  const tone = dir === "up" ? "text-bad" : dir === "down" ? "text-good" : "text-muted";
  const unit = lang === "ar" ? "ل.س" : "SYP";

  const refresh = async () => {
    setBusy(true);
    try {
      await post("/fx/refresh");
    } catch {
      /* the card keeps the last good rate */
    }
    await load();
    setBusy(false);
  };

  return (
    <div ref={box} data-tour="rate" className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={tr("سعر الدولار اليوم", "Today's dollar rate")}
        className="group flex items-center gap-1.5 rounded-full border border-line bg-gradient-to-l from-good/10 via-surface to-surface px-2 py-1 text-sm shadow-sm transition hover:border-good/50 min-[360px]:px-2.5 sm:px-3"
      >
        <span className="relative flex h-2 w-2 max-[359px]:hidden" aria-hidden>
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-good opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-good" />
        </span>
        <span className="num ltr whitespace-nowrap font-bold">
          {/* phones: the header is one row, so the pill shows just the rate (the pop-up says what it is) */}
          <span className="hidden sm:inline">$1 = </span>
          {fmt(c.rate)} <span className="text-xs font-semibold text-muted">{unit}</span>
        </span>
        {prev && <span className={`num hidden text-xs font-bold sm:inline ${tone}`}>{arrow}</span>}
      </button>

      {open && (
        <div className="fixed inset-x-3 top-[60px] z-40 rounded-2xl sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-2 sm:w-72 border border-line bg-surface p-4 shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs text-muted">{tr("سعر الدولار اليوم", "Today's dollar rate")}</div>
              <div className="num ltr mt-0.5 text-2xl font-black">
                {fmt(c.rate)} <span className="text-sm font-semibold text-muted">{unit}</span>
              </div>
            </div>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${c.source === "manual" ? "bg-warn/10 text-warn" : "bg-good/10 text-good"}`}>
              {c.source === "manual" ? tr("يدوي", "Manual") : tr("مباشر", "Live")}
            </span>
          </div>
          {prev && (
            <div className={`num ltr mt-1 text-sm font-semibold ${tone}`}>
              {arrow} {diff > 0 ? "+" : ""}
              {fmt(diff)} ({pct > 0 ? "+" : ""}
              {pct.toFixed(2)}%)
              <span className="ms-1 font-normal text-muted">{tr("عن اللي قبله", "vs previous")}</span>
            </div>
          )}
          <Spark points={pts} className="mt-3 h-10 w-full" />
          <div className="mt-2 grid grid-cols-2 gap-2 text-center text-xs">
            <div className="rounded-lg bg-sunken px-2 py-1.5">
              <div className="text-muted">{tr("100 ألف ل.س", "100,000 SYP")}</div>
              <div className="num ltr font-bold">${fmt(100000 / c.rate)}</div>
            </div>
            <div className="rounded-lg bg-sunken px-2 py-1.5">
              <div className="text-muted">$100</div>
              <div className="num ltr font-bold">
                {fmt(100 * c.rate)} {unit}
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted">
            <span>{tr("آخر تحديث", "Updated")} {ago(c.updatedAt, tr)}</span>
            <div className="flex gap-1">
              {can("settings", "edit") && (
                <button type="button" className="btn min-h-[40px] px-3 py-1 text-xs sm:min-h-0 sm:px-2" disabled={busy} onClick={() => void refresh()}>
                  {busy ? "…" : <><G n="refresh" /> {tr("حدّث", "Refresh")}</>}
                </button>
              )}
              {can("settings", "view") && (
                <Link to="/settings/currency" className="btn min-h-[40px] px-3 py-1 text-xs sm:min-h-0 sm:px-2" onClick={() => setOpen(false)}>
                  {tr("الإعدادات", "Settings")}
                </Link>
              )}
            </div>
          </div>
          {c.hideUsd && <p className="mt-2 border-t border-line pt-2 text-xs text-faint">{tr("كل المبالغ بالنظام معروضة بالليرة السورية على هالسعر.", "All amounts in the system are shown in Syrian pounds at this rate.")}</p>}
        </div>
      )}
    </div>
  );
}
