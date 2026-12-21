export type Currency = "USD" | "SYP";

/**
 * How money is shown. The books keep many amounts in USD; with `hideUsd` (the shop's choice, on by
 * default) every USD amount is shown in Syrian pounds at today's `rate`, so no dollar appears anywhere.
 * Set once from the server before the screens render (staff app, portal, invoice page, public menu).
 */
export interface MoneyDisplay {
  hideUsd: boolean;
  rate: number | null;
}
const display: MoneyDisplay & { lang: "ar" | "en" } = { hideUsd: false, rate: null, lang: "ar" };
export function setMoneyDisplay(d: Partial<MoneyDisplay> | null | undefined) {
  if (!d) return;
  if (typeof d.hideUsd === "boolean") display.hideUsd = d.hideUsd;
  if (d.rate !== undefined) display.rate = d.rate && d.rate > 0 ? d.rate : null;
}
/** Kept in step with the UI language, for amounts formatted without one. */
export const setMoneyLang = (lang: "ar" | "en") => {
  display.lang = lang;
};
/** True when the dollar may appear (pickers, labels). */
export const showsUsd = () => !display.hideUsd;
/** The currencies a picker offers; a record already in USD keeps that choice so editing it stays honest. */
export const currencyChoices = (current?: Currency): Currency[] => (display.hideUsd && current !== "USD" ? ["SYP"] : ["USD", "SYP"]);
/** A form's starting currency: SYP while the dollar is hidden. */
export const startCurrency = (preferred: Currency | undefined | null): Currency => (display.hideUsd ? "SYP" : (preferred ?? "USD"));
/** Today's rate (SYP per USD) as the screens use it, or null. */
export const displayRate = () => display.rate;

/** 1,234.50 $ / 120,000 ل.س — SYP has no decimals. */
export function money(v: number | null | undefined, currency: Currency = "USD", lang: "ar" | "en" = display.lang) {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  if (currency === "USD" && display.hideUsd && display.rate) return money(v * display.rate, "SYP", lang);
  const n = currency === "SYP" ? Math.round(v).toLocaleString("en-US") : Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (currency === "SYP") return lang === "ar" ? `${n} ل.س` : `SYP ${n}`;
  return `${v < 0 ? "-" : ""}$${n}`;
}
/** The currency staff type amounts in: pounds while the dollar is hidden, even when the order itself is kept in USD. */
export const typedCurrency = (c: Currency): Currency => (c === "USD" && display.hideUsd && display.rate ? "SYP" : c);
/** A typed amount turned into the order's currency. */
export const fromTyped = (v: number, c: Currency) => (typedCurrency(c) !== c && display.rate ? v / display.rate : v);
/** An amount of the order turned into the number staff would type (pounds are whole). */
export const toTyped = (v: number, c: Currency) => (typedCurrency(c) === "SYP" ? Math.round(c === "USD" && display.rate ? v * display.rate : v) : Math.round(v * 100) / 100);
export const usd = (v: number | null | undefined) => money(v, "USD");

/** Quantities: up to 3 decimals, no trailing zeros. */
export const qty = (v: number | null | undefined) => (v === null || v === undefined ? "—" : (Math.round(v * 1000) / 1000).toLocaleString("en-US", { maximumFractionDigits: 3 }));
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${(Math.round(v * 10) / 10).toLocaleString("en-US")}%`);

const p2 = (n: number) => String(n).padStart(2, "0");
/** Local calendar date (YYYY-MM-DD) — the shop's business day. */
export const today = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const thisMonth = () => today().slice(0, 7);
export const addDaysTo = (date: string, days: number) => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return today(d);
};
export const monthStartOf = (date: string) => `${date.slice(0, 7)}-01`;

export const UNIT_LABEL: Record<string, { ar: string; en: string }> = {
  kg: { ar: "كيلو", en: "kg" },
  g: { ar: "غ", en: "g" },
  l: { ar: "ليتر", en: "L" },
  ml: { ar: "مل", en: "ml" },
  pc: { ar: "قطعة", en: "pc" },
  box: { ar: "علبة", en: "Box" },
};

export const MOVE_LABEL: Record<string, { ar: string; en: string }> = {
  sale: { ar: "بيع", en: "Sale" },
  client_payment: { ar: "دفعة زبون", en: "Client payment" },
  topup: { ar: "شحن رصيد", en: "Top-up" },
  expense: { ar: "مصروف", en: "Expense" },
  purchase: { ar: "مشتريات", en: "Purchase" },
  transfer: { ar: "تحويل", en: "Transfer" },
  handover: { ar: "تسليم مندوب", en: "Rep handover" },
  count_adjust: { ar: "فرق جرد", en: "Count difference" },
  deposit: { ar: "إضافة نقد", en: "Cash added" },
  salary: { ar: "رواتب", en: "Salaries" },
  advance: { ar: "سلفة", en: "Advance" },
  opening: { ar: "رصيد افتتاحي", en: "Opening" },
  withdrawal: { ar: "سحب شخصي", en: "Withdrawal" },
  refund: { ar: "استرداد", en: "Refund" },
};

/** Parse a number typed by a person (accepts Arabic digits and commas). */
export function num(v: string): number {
  const s = v.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/,/g, "").trim();
  return s === "" ? NaN : Number(s);
}

/** Notification titles come from the server with an emoji for phone push messages; inside the app the
 *  emoji is dropped (the list shows its own icons). Also cleans older stored notifications. */
const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2B06}\u{1F000}-\u{1F2FF}\u{FE0F}]/gu;
export const noEmoji = (s: string) => s.replace(EMOJI, "").replace(/\s{2,}/g, " ").trim();
