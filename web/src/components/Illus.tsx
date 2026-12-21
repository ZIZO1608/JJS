import type { ReactNode } from "react";

/**
 * Small spot illustrations for empty states, success screens and guides. Built only from the theme
 * colours (brand / ink / surface / sunken / good), so they follow light and dark mode by themselves.
 */
export type IllusName =
  | "empty"
  | "done"
  | "basket"
  | "bell"
  | "install"
  | "desktop"
  | "lock"
  | "receipt"
  | "offline"
  | "food"
  | "welcome"
  | "delivery";

// shared strokes: outline in ink, soft fills
const O = "stroke-ink/80";
const SW = 2.2;

const scenes: Record<IllusName, ReactNode> = {
  empty: (
    <>
      <path d="M30 50h60l-6 26H36z" className={`fill-surface ${O}`} strokeWidth={SW} strokeLinejoin="round" />
      <path d="M30 50l10-16h40l10 16" className={`fill-sunken ${O}`} strokeWidth={SW} strokeLinejoin="round" />
      <path d="M48 62h24" className="stroke-brand" strokeWidth={SW + 0.4} strokeLinecap="round" />
    </>
  ),
  done: (
    <>
      <circle cx="60" cy="50" r="24" className="fill-good/15 stroke-good" strokeWidth={SW} />
      <path d="M49 50.5l7.5 7.5L72 42.5" className="stroke-good" strokeWidth={SW + 1} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M26 30l4 2M94 28l-4 3M24 66l5-1M96 68l-5-2M60 14v5" className="stroke-brand" strokeWidth={SW} strokeLinecap="round" />
      <circle cx="35" cy="20" r="2.4" className="fill-brand" />
      <circle cx="88" cy="80" r="2.4" className="fill-brand/60" />
    </>
  ),
  basket: (
    <>
      <path d="M26 44h68l-7 32H33z" className={`fill-surface ${O}`} strokeWidth={SW} strokeLinejoin="round" />
      <path d="M44 44l10-18M76 44 66 26" className={O} strokeWidth={SW} strokeLinecap="round" fill="none" />
      <path d="M46 54v12M60 54v12M74 54v12" className="stroke-brand/70" strokeWidth={SW} strokeLinecap="round" />
      <path d="M22 44h76" className={O} strokeWidth={SW} strokeLinecap="round" />
    </>
  ),
  bell: (
    <>
      <path d="M42 62V46a18 18 0 0 1 36 0v16l5 7H37z" className={`fill-surface ${O}`} strokeWidth={SW} strokeLinejoin="round" />
      <path d="M54 74a6 6 0 0 0 12 0" className={O} strokeWidth={SW} strokeLinecap="round" fill="none" />
      <circle cx="78" cy="30" r="8" className="fill-brand" />
      <path d="M90 44c3 3 4 7 3 11M30 44c-3 3-4 7-3 11" className="stroke-brand/60" strokeWidth={SW} strokeLinecap="round" fill="none" />
    </>
  ),
  install: (
    <>
      <rect x="42" y="14" width="36" height="66" rx="7" className={`fill-surface ${O}`} strokeWidth={SW} />
      <path d="M55 73h10" className={O} strokeWidth={SW} strokeLinecap="round" />
      <rect x="51" y="30" width="18" height="18" rx="5" className="fill-brand" />
      <path d="M60 34v8M56.5 39l3.5 3.5 3.5-3.5" className="stroke-white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M52 56h16M55 62h10" className="stroke-ink/30" strokeWidth={SW} strokeLinecap="round" />
    </>
  ),
  desktop: (
    <>
      <rect x="24" y="18" width="72" height="48" rx="5" className={`fill-surface ${O}`} strokeWidth={SW} />
      <path d="M48 80h24M60 66v14" className={O} strokeWidth={SW} strokeLinecap="round" />
      <rect x="51" y="32" width="18" height="18" rx="5" className="fill-brand" />
      <path d="M60 36v8M56.5 41l3.5 3.5 3.5-3.5" className="stroke-white" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  ),
  lock: (
    <>
      <rect x="38" y="44" width="44" height="34" rx="6" className={`fill-surface ${O}`} strokeWidth={SW} />
      <path d="M47 44v-8a13 13 0 0 1 26 0v8" className={O} strokeWidth={SW} fill="none" />
      <circle cx="60" cy="58" r="4" className="fill-brand" />
      <path d="M60 62v6" className="stroke-brand" strokeWidth={SW + 0.6} strokeLinecap="round" />
    </>
  ),
  receipt: (
    <>
      <path d="M40 14h40v66l-6.5-4-6.5 4-7-4-7 4-6.5-4-6.5 4z" className={`fill-surface ${O}`} strokeWidth={SW} strokeLinejoin="round" />
      <path d="M50 30h20M50 40h20M50 50h12" className="stroke-ink/30" strokeWidth={SW} strokeLinecap="round" />
      <circle cx="82" cy="62" r="11" className="fill-brand" />
      <path d="M82 56v7M82 67h.01" className="stroke-white" strokeWidth={2.4} strokeLinecap="round" />
    </>
  ),
  offline: (
    <>
      <path d="M28 44a46 46 0 0 1 64 0M38 54a32 32 0 0 1 44 0M48 64a17 17 0 0 1 24 0" className={O} strokeWidth={SW + 0.4} strokeLinecap="round" fill="none" />
      <circle cx="60" cy="74" r="3.5" className="fill-ink/80" />
      <path d="M32 24l56 56" className="stroke-brand" strokeWidth={SW + 1} strokeLinecap="round" />
    </>
  ),
  food: (
    <>
      <path d="M28 56a32 20 0 0 1 64 0z" className="fill-brand/25 stroke-ink/70" strokeWidth={SW} strokeLinejoin="round" />
      <path d="M26 62h68" className="stroke-good/70" strokeWidth={SW + 2} strokeLinecap="round" />
      <path d="M30 68h60l-4 8H34z" className="fill-brand/40 stroke-ink/70" strokeWidth={SW} strokeLinejoin="round" />
      <circle cx="48" cy="46" r="1.8" className="fill-ink/60" />
      <circle cx="60" cy="42" r="1.8" className="fill-ink/60" />
      <circle cx="72" cy="46" r="1.8" className="fill-ink/60" />
    </>
  ),
  welcome: (
    <>
      <path d="M34 80l12-34 22 22z" className="fill-brand/25 stroke-ink/80" strokeWidth={SW} strokeLinejoin="round" />
      <path d="M46 46l22 22" className="stroke-ink/80" strokeWidth={SW} />
      <path d="M62 30c0 6 3 9 9 9M86 44c-5 0-8 2-9 6M78 20l2 5" className="stroke-brand" strokeWidth={SW} strokeLinecap="round" fill="none" />
      <circle cx="88" cy="28" r="2.6" className="fill-brand" />
      <circle cx="56" cy="20" r="2.2" className="fill-good" />
      <circle cx="92" cy="62" r="2.2" className="fill-good" />
    </>
  ),
  delivery: (
    <>
      <circle cx="38" cy="70" r="9" className={`fill-surface ${O}`} strokeWidth={SW} />
      <circle cx="84" cy="70" r="9" className={`fill-surface ${O}`} strokeWidth={SW} />
      <path d="M47 66h22l7-24h-9M76 42l8 28" className={O} strokeWidth={SW} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <rect x="26" y="40" width="24" height="20" rx="3" className="fill-brand stroke-ink/80" strokeWidth={SW} />
      <path d="M18 34h8M14 46h8" className="stroke-brand/60" strokeWidth={SW} strokeLinecap="round" />
    </>
  ),
};

export function Illus({ name, className = "h-24 w-28" }: { name: IllusName; className?: string }) {
  return (
    <svg viewBox="0 0 120 96" className={`mx-auto block ${className}`} aria-hidden fill="none">
      <ellipse cx="60" cy="52" rx="50" ry="40" className="fill-brand/[.07]" />
      {scenes[name]}
    </svg>
  );
}
