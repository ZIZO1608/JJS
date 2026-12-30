import { money, toTyped, typedCurrency, type Currency } from "../lib/format";
import type { Lang } from "../lib/i18n";

/** What /api/public/menu sends: only the products the admin switched on, never costs. */
export interface MenuProduct {
  id: string;
  nameAr: string;
  nameEn: string;
  descAr: string;
  descEn: string;
  allergens: string;
  photo: string;
  groupIds: string[];
  price?: number;
  currency?: Currency;
}
export interface MenuOption {
  id: string;
  nameAr: string;
  nameEn: string;
  priceDelta?: number;
  currency?: Currency;
}
export interface MenuGroup {
  id: string;
  nameAr: string;
  nameEn: string;
  minSelect: number;
  maxSelect: number;
  options: MenuOption[];
}
export interface MenuCategory {
  id: string;
  nameAr: string;
  nameEn: string;
  products: MenuProduct[];
}
export interface MenuData {
  business: { nameAr: string; nameEn: string; phone: string; address: string; logo: string };
  page: {
    showPrices: boolean;
    whatsapp: string;
    heroTitleAr: string;
    heroTitleEn: string;
    heroSubtitleAr: string;
    heroSubtitleEn: string;
    aboutAr: string;
    aboutEn: string;
    hoursAr: string;
    hoursEn: string;
    instagram: string;
    facebook: string;
    mapUrl: string;
    /** The option group (bread) whose options are the first tiles; "" = categories only. */
    entryGroupId: string;
  };
  categories: MenuCategory[];
  groups: MenuGroup[];
}

/** "Ar" or "En" field of an object, falling back to the other language when one is empty. */
export const by = (lang: Lang) => (o: object, base: string) => {
  const r = o as Record<string, unknown>;
  const a = String(r[`${base}Ar`] ?? "");
  const e = String(r[`${base}En`] ?? "");
  return lang === "ar" ? a || e : e || a;
};

/* ---------- ingredients ---------- */

/** `ar` also identifies the ingredient in a saved basket. */
export interface Ingredient {
  ar: string;
  en: string;
}

const parts = (desc: string) =>
  desc
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);

/** The shop writes what is inside as "turkey / lettuce / mayo". Anything without a "/" is just a sentence. */
export function ingredientsOf(p: MenuProduct): Ingredient[] {
  const ar = parts(p.descAr);
  const en = parts(p.descEn);
  const base = ar.length > 1 ? ar : en;
  if (base.length < 2) return [];
  const matched = ar.length === en.length;
  return base.map((s, i) => ({ ar: s, en: matched ? en[i]! : s }));
}

export const groupsOf = (p: MenuProduct, data: MenuData) => data.groups.filter((g) => p.groupIds.includes(g.id));

/** What a client may leave out: all but the first (main) ingredient. The shop's own "بدون …" options replace this list. */
export function removableOf(p: MenuProduct, data: MenuData): Ingredient[] {
  if (groupsOf(p, data).some((g) => g.options.some((o) => o.nameAr.startsWith("بدون")))) return [];
  return ingredientsOf(p).slice(1);
}

export const customisable = (p: MenuProduct, data: MenuData) => groupsOf(p, data).length > 0 || removableOf(p, data).length > 0;

/** The first-choice group is always picked here, even though it stays optional at the counter. */
export const minOf = (g: MenuGroup, data: MenuData) => (g.id === data.page.entryGroupId ? Math.max(1, g.minSelect) : g.minSelect);

/* ---------- prices ---------- */

export type Amounts = Partial<Record<Currency, number>>;

/** Pounds and dollars stay apart unless the shop hides the dollar; then everything is in pounds. */
export function lineAmounts(p: MenuProduct, options: MenuOption[], qty: number): Amounts {
  const out: Amounts = {};
  if (p.price === undefined || !p.currency) return out;
  const add = (v: number, c: Currency) => {
    const shown = typedCurrency(c);
    out[shown] = (out[shown] ?? 0) + toTyped(v, c) * qty;
  };
  add(p.price, p.currency);
  for (const o of options) if (o.priceDelta && o.currency) add(o.priceDelta, o.currency);
  return out;
}
export const sumAmounts = (all: Amounts[]) =>
  all.reduce<Amounts>((t, a) => {
    for (const [c, v] of Object.entries(a) as [Currency, number][]) t[c] = (t[c] ?? 0) + v;
    return t;
  }, {});
export const amountText = (a: Amounts, lang: Lang) => (Object.entries(a) as [Currency, number][]).map(([c, v]) => money(v, c, lang)).join(" + ");

/* ---------- basket ---------- */

export const MAX_QTY = 99;
export interface BasketLine {
  key: string;
  productId: string;
  optionIds: string[];
  /** Ingredients left out (Ingredient.ar). */
  without: string[];
  qty: number;
}
export const lineKey = (l: { productId: string; optionIds: string[]; without: string[] }) => [l.productId, [...l.optionIds].sort().join(","), [...l.without].sort().join(",")].join("|");

const BASKET_KEY = "jjs.menu.lines";
const isLine = (l: unknown): l is BasketLine => {
  const x = l as BasketLine | null;
  return !!x && typeof x.key === "string" && typeof x.productId === "string" && Array.isArray(x.optionIds) && Array.isArray(x.without) && Number.isInteger(x.qty) && x.qty > 0;
};
export const readBasket = (): BasketLine[] => {
  try {
    const v = JSON.parse(localStorage.getItem(BASKET_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter(isLine) : [];
  } catch {
    return [];
  }
};
export const saveBasket = (b: BasketLine[]) => {
  try {
    localStorage.setItem(BASKET_KEY, JSON.stringify(b));
  } catch {
    /* private window: the basket just isn't remembered */
  }
};

/** Basket lines with their product, options and price, as the menu is now. */
export function resolveLines(basket: BasketLine[], data: MenuData) {
  const products = new Map(data.categories.flatMap((c) => c.products.map((p) => [p.id, p] as const)));
  return basket.flatMap((l) => {
    const p = products.get(l.productId);
    if (!p) return [];
    const options = groupsOf(p, data).flatMap((g) => g.options.filter((o) => l.optionIds.includes(o.id)));
    const without = removableOf(p, data).filter((i) => l.without.includes(i.ar));
    return [{ key: l.key, p, qty: l.qty, options, without, amounts: lineAmounts(p, options, l.qty) }];
  });
}
