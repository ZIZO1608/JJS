/**
 * Automatic offers as the screens see them (server: services/promotions.ts). One wording for the dashboard,
 * the cashier and the portal: "20 free pieces", "10% off", "add 3 more pieces and get 20 free".
 */
import type { Currency } from "./format";

export type PromoKind = "per_piece" | "order_off" | "gift";
export type GiftMode = "client" | "staff" | "fixed";

export interface GiftPick {
  ruleId: string;
  productId: string;
  qty: number;
}

export interface GiftChoice {
  productId: string;
  nameAr: string;
  nameEn: string;
  /** One piece at this client's price, in the order currency. */
  unitPrice: number;
}

/** An offer the order reached (quote.promos.applied). */
export interface AppliedPromo {
  id: string;
  kind: PromoKind;
  nameAr: string;
  nameEn: string;
  /** Money off the order, in the order currency (0 for gifts). */
  amount: number;
  perPiece: number;
  pct: number;
  /** Gift pieces the order gets, who picks them, the choices, what is picked, and what is left to pick. */
  giftQty: number;
  giftMode: GiftMode;
  giftChoices: GiftChoice[];
  giftPicked: { productId: string; qty: number }[];
  giftMissing: number;
}

/** An offer the order hasn't reached yet (quote.promos.next). */
export interface NextPromo {
  id: string;
  kind: PromoKind;
  nameAr: string;
  nameEn: string;
  trigger: "pieces" | "amount";
  missingQty: number;
  /** In the order currency. */
  missingAmount: number;
  perPiece: number;
  pct: number;
  amountOff: number;
  giftQty: number;
  saving: number;
}

export interface Promos {
  applied: AppliedPromo[];
  next: NextPromo[];
}

type Tr = (ar: string, en: string) => string;
type Fmt = (n: number) => string;

/** What the offer gives, short: "20 free pieces" / "10% off" / "1,000 SYP off each piece" / "5,000 SYP off". */
export function rewardWords(p: { kind: PromoKind; giftQty: number; pct: number; perPiece?: number; amountOff?: number; amount?: number }, tr: Tr, fmt: Fmt) {
  if (p.kind === "gift") return tr(`${p.giftQty} قطعة هدية`, `${p.giftQty} free ${p.giftQty === 1 ? "piece" : "pieces"}`);
  if (p.kind === "per_piece") return tr(`${fmt(p.perPiece ?? 0)} حسم عالقطعة`, `${fmt(p.perPiece ?? 0)} off each piece`);
  if (p.pct > 0) return tr(`حسم ${p.pct}٪`, `${p.pct}% off`);
  return tr(`حسم ${fmt(p.amountOff ?? p.amount ?? 0)}`, `${fmt(p.amountOff ?? p.amount ?? 0)} off`);
}

/** The nudge: "Add 3 more pieces and get 20 free pieces" / "Add 12,000 SYP more and get 10% off". */
export function hintWords(n: NextPromo, tr: Tr, fmt: Fmt) {
  const reward = rewardWords(n, tr, fmt);
  if (n.trigger === "amount") return tr(`زيد ${fmt(n.missingAmount)} عالطلب وخد ${reward}`, `Add ${fmt(n.missingAmount)} more and get ${reward}`);
  return n.missingQty === 1
    ? tr(`زيد قطعة وحدة وخد ${reward}`, `Add 1 more piece and get ${reward}`)
    : tr(`زيد ${n.missingQty} قطع وخد ${reward}`, `Add ${n.missingQty} more pieces and get ${reward}`);
}

/** Who picks the gift, in words for the person looking. */
export function giftModeWords(mode: GiftMode, tr: Tr) {
  if (mode === "client") return tr("الزبون بيختار", "The client picks");
  if (mode === "staff") return tr("المحل بيختار", "The shop picks");
  return tr("هدية محددة", "A set gift");
}

/** Picks for one offer, never more than it gives: used by every gift picker. */
export function setPick(picks: GiftPick[], ruleId: string, productId: string, qty: number, max: number): GiftPick[] {
  const others = picks.filter((p) => !(p.ruleId === ruleId && p.productId === productId));
  const usedElsewhere = others.filter((p) => p.ruleId === ruleId).reduce((s, p) => s + p.qty, 0);
  const n = Math.max(0, Math.min(qty, max - usedElsewhere));
  return n > 0 ? [...others, { ruleId, productId, qty: n }] : others;
}

/** Drops picks for offers the order no longer reaches, and trims to what each offer gives now. */
export function keepValidPicks(picks: GiftPick[], applied: AppliedPromo[]): GiftPick[] {
  const out: GiftPick[] = [];
  for (const p of picks) {
    const offer = applied.find((a) => a.id === p.ruleId && a.kind === "gift" && a.giftMode !== "fixed");
    if (!offer || !offer.giftChoices.some((c) => c.productId === p.productId)) continue;
    const used = out.filter((x) => x.ruleId === p.ruleId).reduce((s, x) => s + x.qty, 0);
    const n = Math.min(p.qty, offer.giftQty - used);
    if (n > 0) out.push({ ...p, qty: n });
  }
  return out;
}

/** A gift line on an order or receipt: discountRule "gift:<offer id>". */
export const isGiftLine = (l: { discountRule?: string | null }) => !!l.discountRule?.startsWith("gift:");

export type { Currency };
