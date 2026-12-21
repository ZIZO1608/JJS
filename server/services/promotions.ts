/**
 * Automatic offers (Settings → Automatic discounts): money off each piece, money or a percentage off the order,
 * and free gift pieces. Each offer can be limited to some products, dates, week days, hours, clients, and to
 * once per client / day / week / month or a number of uses in total.
 *
 * Within one kind only the best reached offer counts (20+ and 50+ are steps of the same deal). Across kinds,
 * offers that "combine" all apply together; an offer that doesn't combine is given alone instead, when it is
 * worth more to the client than all the combining ones together.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Currency } from "../../shared/money.js";
import { discountRules } from "../db/schema.js";
import { roundMoney, type Q } from "../lib/biz.js";

export type PromoRule = typeof discountRules.$inferSelect;
export type PromoKind = PromoRule["kind"];

/** One piece of a product at this client's price, plain (no add-ons): what a gift piece is worth. */
export interface GiftChoice {
  productId: string;
  nameAr: string;
  nameEn: string;
  unitPrice: number;
}

export interface GiftInput {
  ruleId: string;
  productId: string;
  qty: number;
}

export interface PromoLine {
  productId: string;
  categoryId: string | null;
  qty: number;
  freeQty: number;
  unitPrice: number;
  lineTotal: number;
  discount: number;
}

export interface AppliedPromo {
  id: string;
  kind: PromoKind;
  nameAr: string;
  nameEn: string;
  trigger: PromoRule["trigger"];
  minQty: number;
  /** The threshold in the order currency when the offer counts the amount. */
  minAmount: number;
  /** Money off the order (per_piece and order_off), in the order currency. */
  amount: number;
  perPiece: number;
  pct: number;
  /** How many times the threshold fits, for "for every 100 → 20". 1 when it doesn't repeat. */
  times: number;
  /** Gift pieces the order gets, who picks them, from which products, and what is picked so far. */
  giftQty: number;
  giftMode: PromoRule["giftMode"];
  giftChoices: GiftChoice[];
  giftPicked: { productId: string; qty: number }[];
  /** Gift pieces nobody picked yet (the client or the shop still has to choose). */
  giftMissing: number;
  stacks: boolean;
  /** "For every": the reward grows with the order. */
  repeat: boolean;
  /** What the offer is worth to the client: money off, or the gift pieces at their price. */
  value: number;
}

/** An offer the order hasn't reached yet: "add 5 more pieces and get 20 free". */
export interface NextPromo {
  id: string;
  kind: PromoKind;
  nameAr: string;
  nameEn: string;
  trigger: PromoRule["trigger"];
  /** What is still missing: pieces, or an amount in the order currency. */
  missingQty: number;
  missingAmount: number;
  perPiece: number;
  pct: number;
  amountOff: number;
  giftQty: number;
  /** About what the client would save, in the order currency. */
  saving: number;
}

export interface PromoContext {
  client: { id: string; tagId: string | null; tierId: string | null } | null;
  channel: "staff" | "portal";
  lines: PromoLine[];
  currency: Currency;
  /** An amount in another currency in the order currency; null when there is no exchange rate. */
  conv: (amount: number, from: Currency) => number | null;
  priceOf: (productId: string) => GiftChoice | null;
  gifts: GiftInput[];
  /** The client is the one choosing (portal): gifts the shop picks are not theirs to choose. */
  byClient: boolean;
  /** When the order was asked for: dates, week days and hours are checked against it. */
  at: Date;
}

export interface Promotions {
  applied: AppliedPromo[];
  next: NextPromo[];
}

const ids = (json: string): string[] => {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};
const p2 = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const hm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;

/** Dates, week days and hours. Hours "22:00 → 02:00" run past midnight. */
export function promoOpenAt(r: Pick<PromoRule, "startDate" | "endDate" | "daysJson" | "fromTime" | "toTime">, at: Date) {
  const day = ymd(at);
  if (r.startDate && day < r.startDate) return false;
  if (r.endDate && day > r.endDate) return false;
  const days = ids(r.daysJson).map(Number);
  if (days.length && !days.includes(at.getDay())) return false;
  const t = hm(at);
  if (r.fromTime && r.toTime) return r.fromTime <= r.toTime ? t >= r.fromTime && t < r.toTime : t >= r.fromTime || t < r.toTime;
  if (r.fromTime) return t >= r.fromTime;
  if (r.toTime) return t < r.toTime;
  return true;
}

function audienceOk(tx: Q, r: PromoRule, client: PromoContext["client"]) {
  if (r.audience === "all") return true;
  if (!client) return false;
  if (r.audience === "first_order") {
    const n = tx.get<{ n: number }>(sql`select count(*) as n from orders where client_id = ${client.id} and type = 'normal' and status != 'cancelled' and deleted_at is null`)?.n ?? 0;
    return n === 0;
  }
  const want = new Set(ids(r.audienceIdsJson));
  if (r.audience === "tags") return !!client.tagId && want.has(client.tagId);
  return !!client.tierId && want.has(client.tierId);
}

/** Uses that still count: the order wasn't cancelled. */
function usesSince(tx: Q, ruleId: string, clientId: string | null, since: string | null) {
  return (
    tx.get<{ n: number }>(
      sql`select count(*) as n from order_promotions p join orders o on o.id = p.order_id
          where p.rule_id = ${ruleId} and p.deleted_at is null and o.status != 'cancelled' and o.deleted_at is null
          ${clientId ? sql`and p.client_id = ${clientId}` : sql``}
          ${since ? sql`and p.business_date >= ${since}` : sql``}`,
    )?.n ?? 0
  );
}

function limitOk(tx: Q, r: PromoRule, client: PromoContext["client"], at: Date) {
  if (r.maxUses > 0 && usesSince(tx, r.id, null, null) >= r.maxUses) return false;
  if (r.limitPer === "none" || !client) return true;
  const day = ymd(at);
  const since = r.limitPer === "once" ? null : r.limitPer === "day" ? day : r.limitPer === "week" ? ymd(new Date(at.getFullYear(), at.getMonth(), at.getDate() - 6)) : day.slice(0, 8) + "01";
  return usesSince(tx, r.id, client.id, since) === 0;
}

/** The offers that are on for this order (dates, hours, who, limits), before looking at what is in it. */
export function openRules(tx: Q, ctx: Pick<PromoContext, "client" | "channel" | "at">) {
  return tx
    .select()
    .from(discountRules)
    .where(and(isNull(discountRules.deletedAt), eq(discountRules.active, true)))
    .all()
    .filter((r) => (r.appliesTo === "all" || r.appliesTo === ctx.channel) && promoOpenAt(r, ctx.at) && audienceOk(tx, r, ctx.client) && limitOk(tx, r, ctx.client, ctx.at))
    .sort((a, b) => a.minQty - b.minQty || a.minAmount - b.minAmount);
}

export function evaluatePromotions(tx: Q, ctx: PromoContext): Promotions {
  const { currency } = ctx;
  const rules = openRules(tx, ctx);
  const reached: AppliedPromo[] = [];
  const pending: { r: PromoRule; missingQty: number; missingAmount: number; base: Omit<AppliedPromo, "times" | "amount" | "value"> & { saving: (times: number) => number } }[] = [];

  for (const r of rules) {
    const pids = new Set(ids(r.productIdsJson));
    const cids = new Set(ids(r.categoryIdsJson));
    const inScope = (l: PromoLine) => (!pids.size && !cids.size) || pids.has(l.productId) || (!!l.categoryId && cids.has(l.categoryId));
    const scope = ctx.lines.filter(inScope);
    const qty = scope.reduce((s, l) => s + l.qty, 0);
    const paidPieces = scope.reduce((s, l) => s + l.qty - l.freeQty, 0);
    const paidAmount = roundMoney(Math.max(0, scope.reduce((s, l) => s + l.lineTotal - l.freeQty * l.unitPrice - l.discount, 0)), currency);

    const minAmount = r.trigger === "amount" ? ctx.conv(r.minAmount, r.currency) : 0;
    if (minAmount === null) continue; // no exchange rate for this offer's currency
    const threshold = r.trigger === "amount" ? minAmount : r.minQty;
    if (!(threshold > 0)) continue;
    const have = r.trigger === "amount" ? paidAmount : qty;
    const times = have >= threshold ? (r.repeat ? Math.floor(have / threshold) : 1) : 0;

    const perPiece = r.kind === "per_piece" ? ctx.conv(r.amountPerPiece, r.currency) : 0;
    const amountOff = r.kind === "order_off" && !(r.pct > 0) ? ctx.conv(r.amountOff, r.currency) : 0;
    if (perPiece === null || amountOff === null) continue;
    const choiceIds = ids(r.giftProductIdsJson);
    const choices = r.kind === "gift" ? (r.giftMode === "fixed" ? choiceIds.slice(0, 1) : choiceIds).map(ctx.priceOf).filter((c): c is GiftChoice => !!c) : [];
    if (r.kind === "gift" && (!choices.length || r.giftQty < 1)) continue;
    const cheapest = choices.length ? Math.min(...choices.map((c) => c.unitPrice)) : 0;

    const moneyFor = (n: number, pieces: number, amount: number) => {
      if (r.kind === "per_piece") return roundMoney(Math.min(amount, (perPiece ?? 0) * pieces), currency);
      if (r.kind === "order_off") return roundMoney(Math.min(amount, r.pct > 0 ? (amount * Math.min(100, r.pct)) / 100 : (amountOff ?? 0) * n), currency);
      return 0;
    };
    const base = {
      id: r.id,
      kind: r.kind,
      nameAr: r.nameAr,
      nameEn: r.nameEn,
      trigger: r.trigger,
      minQty: r.minQty,
      minAmount: roundMoney(minAmount, currency),
      perPiece: roundMoney(perPiece ?? 0, currency),
      pct: r.kind === "order_off" ? r.pct : 0,
      giftQty: 0,
      giftMode: r.giftMode,
      giftChoices: choices,
      giftPicked: [],
      giftMissing: 0,
      stacks: r.stacks,
      repeat: r.repeat,
      saving: (n: number) => (r.kind === "gift" ? r.giftQty * n * cheapest : 0),
    };
    if (times > 0) {
      const amount = moneyFor(times, paidPieces, paidAmount);
      const giftQty = r.kind === "gift" ? r.giftQty * times : 0;
      const value = r.kind === "gift" ? roundMoney(giftQty * cheapest, currency) : amount;
      if (value <= 0) continue;
      const { saving: _s, ...rest } = base;
      reached.push({ ...rest, times, amount, giftQty, value });
    } else {
      // Not there yet: what the client would get at the threshold (free pieces at their price count as paid there).
      const missingQty = r.trigger === "pieces" ? r.minQty - qty : 0;
      const missingAmount = r.trigger === "amount" ? roundMoney(threshold - paidAmount, currency) : 0;
      pending.push({ r, missingQty, missingAmount, base });
    }
  }

  // The best of each kind, then: all the combining ones together, or one that doesn't combine, whichever is worth more.
  const bestOf = new Map<PromoKind, AppliedPromo>();
  for (const p of reached) {
    const cur = bestOf.get(p.kind);
    if (!cur || p.value > cur.value) bestOf.set(p.kind, p);
  }
  const best = [...bestOf.values()];
  const together = best.filter((p) => p.stacks);
  const sum = together.reduce((s, p) => s + p.value, 0);
  const alone = best.filter((p) => !p.stacks).sort((a, b) => b.value - a.value)[0];
  const applied = alone && alone.value > sum ? [alone] : together;

  // Gift pieces: fixed ones are added by themselves; otherwise the picks sent with the order, up to what it gets.
  for (const p of applied) {
    if (p.kind !== "gift") continue;
    if (p.giftMode === "fixed") {
      p.giftPicked = [{ productId: p.giftChoices[0]!.productId, qty: p.giftQty }];
    } else if (!(ctx.byClient && p.giftMode === "staff")) {
      let left = p.giftQty;
      const allowed = new Set(p.giftChoices.map((c) => c.productId));
      for (const g of ctx.gifts) {
        if (left <= 0) break;
        if (g.ruleId !== p.id || !allowed.has(g.productId) || !(g.qty > 0)) continue;
        const n = Math.min(left, Math.floor(g.qty));
        const hit = p.giftPicked.find((x) => x.productId === g.productId);
        if (hit) hit.qty += n;
        else p.giftPicked.push({ productId: g.productId, qty: n });
        left -= n;
      }
    }
    p.giftMissing = p.giftQty - p.giftPicked.reduce((s, x) => s + x.qty, 0);
  }

  // Hints: offers not reached yet that would give more than what the order already gets of that kind.
  const now = new Map(applied.map((p) => [p.kind, p] as const));
  const next: NextPromo[] = pending
    .filter(({ r, base }) => {
      const cur = now.get(r.kind) ?? bestOf.get(r.kind);
      if (!cur) return true;
      if (r.kind === "per_piece") return base.perPiece > cur.perPiece;
      if (r.kind === "gift") {
        // What the offer already reached would give at that size ("every 10 → 3" gives 9 at 30 pieces).
        const at = r.trigger === "pieces" && cur.trigger === "pieces" && cur.repeat && cur.minQty > 0 ? Math.floor(r.minQty / cur.minQty) * (cur.giftQty / Math.max(1, cur.times)) : cur.giftQty;
        return r.giftQty > at;
      }
      return true;
    })
    .map(({ r, missingQty, missingAmount, base }) => {
      const freeNow = ctx.lines.reduce((s, l) => s + l.freeQty, 0);
      const saving =
        r.kind === "per_piece"
          ? roundMoney(base.perPiece * Math.max(0, r.minQty - freeNow), currency)
          : r.kind === "gift"
            ? roundMoney(base.saving(1), currency)
            : r.pct > 0
              ? roundMoney(((base.minAmount || 0) * r.pct) / 100, currency)
              : roundMoney(ctx.conv(r.amountOff, r.currency) ?? 0, currency);
      return {
        id: r.id,
        kind: r.kind,
        nameAr: r.nameAr,
        nameEn: r.nameEn,
        trigger: r.trigger,
        missingQty,
        missingAmount,
        perPiece: base.perPiece,
        pct: base.pct,
        amountOff: r.kind === "order_off" && !(r.pct > 0) ? roundMoney(ctx.conv(r.amountOff, r.currency) ?? 0, currency) : 0,
        giftQty: r.kind === "gift" ? r.giftQty : 0,
        saving,
      };
    });
  return { applied, next };
}
