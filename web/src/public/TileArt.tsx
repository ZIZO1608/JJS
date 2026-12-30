import type { ReactNode } from "react";

type Kind = "burger" | "sandwich" | "salad" | "dessert" | "drink" | "plate";

/** The shop names its own tiles, so the drawing follows the words in the name. */
const WORDS: [Kind, RegExp][] = [
  ["burger", /برغر|برجر|همبرغر|burger/i],
  ["salad", /سلط|salad/i],
  ["dessert", /حلو(?!م)|حلويات|نوتيلا|شوكولا|كيك|dessert|sweet|cake|nutella|chocolate/i],
  ["drink", /مشروب|عصير|قهوة|drink|juice|coffee/i],
  ["sandwich", /صمون|خبز|ساندويش|سندويش|باغيت|samoon|bread|sandwich|baguette/i],
];
const BRAN = /نخالة|نخاله|أسمر|اسمر|bran|brown|whole/i;

const line = { className: "stroke-ink/80", strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

const scene = (kind: Kind, bread: string): ReactNode => {
  switch (kind) {
    case "burger":
      return (
        <>
          <path d="M32 42c0-13 12-20 28-20s28 7 28 20z" {...line} className={`${bread} stroke-ink/80`} />
          <path d="M50 31h.01M60 28h.01M70 31h.01" {...line} />
          <path d="M29 49c5-4 8 4 13 0s8 4 13 0 8 4 13 0 8 4 13 0 7 3 10 0" {...line} className="fill-none stroke-good" strokeWidth={3.4} />
          <path d="M34 57h52l-3 10H37z" {...line} className={`${bread} stroke-ink/80`} />
        </>
      );
    case "sandwich":
      return (
        <>
          <path d="M20 42c0-9 9-14 20-14h40c11 0 20 5 20 14z" {...line} className={`${bread} stroke-ink/80`} />
          <path d="M42 28l-5 8M58 28l-5 8M74 28l-5 8" {...line} />
          <path d="M19 49c5-4 9 4 14 0s9 4 14 0 9 4 14 0 9 4 14 0 9 4 14 0 8 3 12 0" {...line} className="fill-none stroke-good" strokeWidth={3.4} />
          <path d="M21 56h78c0 6-5 10-12 10H33c-7 0-12-4-12-10z" {...line} className={`${bread} stroke-ink/80`} />
        </>
      );
    case "salad":
      return (
        <>
          <path d="M36 44c-6-12 6-20 14-14 2-11 18-11 20 0 8-6 20 2 14 14z" {...line} className="fill-good/25 stroke-good" />
          <circle cx="50" cy="39" r="4.5" {...line} className="fill-brand/60 stroke-ink/80" />
          <circle cx="69" cy="38" r="4.5" {...line} className="fill-brand/60 stroke-ink/80" />
          <path d="M28 45h64c0 14-12 24-32 24S28 59 28 45z" {...line} className="fill-surface stroke-ink/80" />
        </>
      );
    case "dessert":
      return (
        <>
          <path d="M34 40l44-15c6 4 9 9 9 15z" {...line} className="fill-ink/60 stroke-ink/80" />
          <path d="M34 40h53v27H34z" {...line} className="fill-brand/20 stroke-ink/80" />
          <path d="M34 53h53" {...line} className="stroke-ink/60" strokeWidth={5} strokeLinecap="butt" />
          <circle cx="66" cy="22" r="5" {...line} className="fill-brand stroke-ink/80" />
        </>
      );
    case "drink":
      return (
        <>
          <path d="M64 28l5-14h8" {...line} className="fill-none stroke-ink/80" />
          <path d="M42 28h36l-4 42H46z" {...line} className="fill-surface stroke-ink/80" />
          <path d="M43.5 42h33L74 70H46z" {...line} className="fill-brand/40 stroke-ink/80" />
        </>
      );
    default:
      return (
        <>
          <circle cx="60" cy="46" r="22" {...line} className="fill-surface stroke-ink/80" />
          <circle cx="60" cy="46" r="13" {...line} className="fill-brand/20 stroke-ink/80" />
          <path d="M28 28v36M24 28v9c0 5 8 5 8 0v-9M92 64V28c-6 4-6 16 0 19" {...line} className="fill-none stroke-ink/80" />
        </>
      );
  }
};

export function TileArt({ names, className }: { names: string; className: string }) {
  const kind = WORDS.find(([, re]) => re.test(names))?.[0] ?? "plate";
  return (
    <svg viewBox="12 10 96 66" className={className} aria-hidden="true">
      {scene(kind, BRAN.test(names) ? "fill-brand/60" : "fill-brand/20")}
    </svg>
  );
}
