/**
 * The automatic offer as the settings page edits it, the starting templates, and the plain-language
 * sentence that describes a whole offer ("if the order has 100 pieces or more → 20 free pieces …").
 */
import type { GlyphName } from "../../components/Glyph";
import { money, today, type Currency } from "../../lib/format";
import { giftModeWords, rewardWords, type GiftMode, type PromoKind } from "../../lib/promos";

export type Trigger = "pieces" | "amount";
export type Audience = "all" | "first_order" | "tags" | "tiers";
export type LimitPer = "none" | "once" | "day" | "week" | "month";
export type AppliesTo = "all" | "portal" | "staff";

export interface OfferRule {
  id: string;
  nameAr: string;
  nameEn: string;
  kind: PromoKind;
  trigger: Trigger;
  minQty: number;
  minAmount: number;
  amountPerPiece: number;
  pct: number;
  amountOff: number;
  currency: Currency;
  productIds: string[];
  categoryIds: string[];
  giftQty: number;
  giftMode: GiftMode;
  giftProductIds: string[];
  repeat: boolean;
  startDate: string;
  endDate: string;
  days: number[];
  fromTime: string;
  toTime: string;
  audience: Audience;
  audienceIds: string[];
  limitPer: LimitPer;
  maxUses: number;
  stacks: boolean;
  appliesTo: AppliesTo;
  active: boolean;
}

export type OfferBody = Omit<OfferRule, "id">;

export interface ReportRow {
  ruleId: string;
  nameAr: string;
  nameEn: string;
  kind: PromoKind;
  orders: number;
  clients: number;
  amountUsd: number;
  giftQty: number;
  giftValueUsd: number;
  giftCostUsd: number;
  salesUsd: number;
}

type Tr = (ar: string, en: string) => string;
type Lang = "ar" | "en";

export const BLANK: OfferBody = {
  nameAr: "",
  nameEn: "",
  kind: "gift",
  trigger: "pieces",
  minQty: 100,
  minAmount: 0,
  amountPerPiece: 0,
  pct: 0,
  amountOff: 0,
  currency: "SYP",
  productIds: [],
  categoryIds: [],
  giftQty: 20,
  giftMode: "client",
  giftProductIds: [],
  repeat: false,
  startDate: "",
  endDate: "",
  days: [],
  fromTime: "",
  toTime: "",
  audience: "all",
  audienceIds: [],
  limitPer: "none",
  maxUses: 0,
  stacks: true,
  appliesTo: "all",
  active: true,
};

export type TemplateKey = "gift" | "bxgy" | "per_piece" | "order_off";

export const TEMPLATES: { key: TemplateKey; icon: GlyphName; ar: string; en: string; hintAr: string; hintEn: string; body: Partial<OfferBody> }[] = [
  {
    key: "gift",
    icon: "gift",
    ar: "قطع هدية",
    en: "Free pieces",
    hintAr: "مثلاً: 100 قطعة وفوق ← 20 قطعة هدية، الزبون بيختارهن",
    hintEn: "e.g. 100 pieces or more → 20 free pieces, the client picks",
    body: { kind: "gift", trigger: "pieces", minQty: 100, giftQty: 20, giftMode: "client", repeat: false },
  },
  {
    key: "bxgy",
    icon: "party",
    ar: "اشتري X وخد Y",
    en: "Buy X get Y",
    hintAr: "مثلاً: اشتري 5 فلافل وخد وحدة ببلاش، وكل ما زاد بيتكرر",
    hintEn: "e.g. buy 5 falafel, get 1 free, again every 5",
    body: { kind: "gift", trigger: "pieces", minQty: 5, giftQty: 1, giftMode: "fixed", repeat: true },
  },
  {
    key: "per_piece",
    icon: "tag",
    ar: "حسم عالقطعة",
    en: "Off each piece",
    hintAr: "مثلاً: 20 قطعة وفوق ← 1,000 ل.س حسم على كل قطعة",
    hintEn: "e.g. 20 pieces or more → SYP 1,000 off every piece",
    body: { kind: "per_piece", trigger: "pieces", minQty: 20, amountPerPiece: 1000 },
  },
  {
    key: "order_off",
    icon: "percent",
    ar: "حسم عالفاتورة",
    en: "Off the order",
    hintAr: "مثلاً: طلب بـ 500,000 ل.س وفوق ← حسم 10٪",
    hintEn: "e.g. orders of SYP 500,000 or more → 10% off",
    body: { kind: "order_off", trigger: "amount", minQty: 1, minAmount: 500000, pct: 10 },
  },
];

export const KIND_ICON: Record<PromoKind, GlyphName> = { gift: "gift", per_piece: "tag", order_off: "percent" };
export const KIND_TONE: Record<PromoKind, "brand" | "good" | "warn"> = { gift: "brand", per_piece: "good", order_off: "warn" };

export const WHERE: Record<AppliesTo, { ar: string; en: string }> = {
  all: { ar: "البورتال والمحل", en: "Portal and shop" },
  portal: { ar: "البورتال بس", en: "Portal only" },
  staff: { ar: "المحل بس", en: "Shop only" },
};

/** Week days, 0 = Sunday; shown from Saturday like the shop's calendar. */
export const DAY_ORDER = [6, 0, 1, 2, 3, 4, 5];
export const DAY_NAME: { ar: string; en: string }[] = [
  { ar: "الأحد", en: "Sun" },
  { ar: "الاثنين", en: "Mon" },
  { ar: "الثلاثاء", en: "Tue" },
  { ar: "الأربعاء", en: "Wed" },
  { ar: "الخميس", en: "Thu" },
  { ar: "الجمعة", en: "Fri" },
  { ar: "السبت", en: "Sat" },
];

export const LIMIT_WORDS: Record<LimitPer, { ar: string; en: string }> = {
  none: { ar: "بلا حدود", en: "No limit" },
  once: { ar: "مرة وحدة بس", en: "Once only" },
  day: { ar: "مرة باليوم", en: "Once a day" },
  week: { ar: "مرة بالأسبوع", en: "Once a week" },
  month: { ar: "مرة بالشهر", en: "Once a month" },
};

export type OfferStatus = "live" | "scheduled" | "ended" | "paused";
export function offerStatus(r: Pick<OfferRule, "active" | "startDate" | "endDate">, now = today()): OfferStatus {
  if (!r.active) return "paused";
  if (r.endDate && r.endDate < now) return "ended";
  if (r.startDate && r.startDate > now) return "scheduled";
  return "live";
}
export const STATUS_LOOK: Record<OfferStatus, { ar: string; en: string; tone: "good" | "warn" | "bad" | "mute" }> = {
  live: { ar: "شغّال", en: "Running", tone: "good" },
  scheduled: { ar: "مجدول", en: "Scheduled", tone: "warn" },
  ended: { ar: "خلص", en: "Ended", tone: "bad" },
  paused: { ar: "موقوف", en: "Paused", tone: "mute" },
};

export interface Names {
  product: (id: string) => string | undefined;
  category: (id: string) => string | undefined;
  tag: (id: string) => string | undefined;
  tier: (id: string) => string | undefined;
}

/** "فلافل، شاورما و 3 غيرهم" — at most three names. */
export function nameList(ids: string[], nameOf: (id: string) => string | undefined, tr: Tr, max = 3) {
  const names = ids.map(nameOf).filter((n): n is string => !!n);
  if (!names.length) return "";
  const shown = names.slice(0, max).join(tr("، ", ", "));
  const more = names.length - max;
  return more > 0 ? tr(`${shown} و ${more} غيرهم`, `${shown} and ${more} more`) : shown;
}

/** The threshold in words: "100 قطعة" / "500,000 ل.س". */
export function thresholdWords(r: Pick<OfferRule, "trigger" | "minQty" | "minAmount" | "currency">, tr: Tr, lang: Lang) {
  return r.trigger === "amount" ? money(r.minAmount, r.currency, lang) : tr(`${r.minQty} قطعة`, `${r.minQty} ${r.minQty === 1 ? "piece" : "pieces"}`);
}

/** The reward in words, using the shared wording. */
export function offerReward(r: OfferBody, tr: Tr, lang: Lang) {
  return rewardWords({ kind: r.kind, giftQty: r.giftQty, pct: r.kind === "order_off" ? r.pct : 0, perPiece: r.amountPerPiece, amountOff: r.amountOff }, tr, (n) => money(n, r.currency, lang));
}

const linkedGift = (r: OfferBody) => r.trigger === "pieces" && r.kind === "gift" && r.giftMode === "fixed" && r.productIds.length === 1 && r.giftProductIds[0] === r.productIds[0];

/** The whole offer as parts of one sentence; joined with " · " on the cards and in the summary box. */
export function offerSentence(r: OfferBody, names: Names, tr: Tr, lang: Lang): string[] {
  const parts: string[] = [];
  const scope = r.productIds.length ? nameList(r.productIds, names.product, tr) : r.categoryIds.length ? nameList(r.categoryIds, names.category, tr) : "";
  const th = thresholdWords(r, tr, lang);
  const reward = offerReward(r, tr, lang);

  if (linkedGift(r)) {
    const p = names.product(r.productIds[0] ?? "") ?? tr("الصنف", "the product");
    parts.push(tr(`اشتري ${r.minQty} ${p} ← ${r.giftQty} ${p} هدية`, `Buy ${r.minQty} ${p} → ${r.giftQty} ${p} free`));
  } else {
    const cond =
      r.trigger === "amount"
        ? scope
          ? tr(`إذا الطلب من ${scope} وصل ${th} أو أكتر`, `If ${scope} in the order reach ${th} or more`)
          : tr(`إذا الطلب ${th} أو أكتر`, `If the order is ${th} or more`)
        : scope
          ? tr(`إذا الطلب فيه ${th} أو أكتر من ${scope}`, `If the order has ${th} or more of ${scope}`)
          : tr(`إذا الطلب ${th} أو أكتر`, `If the order has ${th} or more`);
    let what = reward;
    if (r.kind === "gift") {
      const from = nameList(r.giftProductIds, names.product, tr, 4);
      if (r.giftMode === "fixed") what = from ? tr(`${r.giftQty} ${from} هدية`, `${r.giftQty} free ${from}`) : reward;
      else if (from) what = `${reward}${tr("، ", ", ")}${giftModeWords(r.giftMode, tr)} ${tr("من", "from")}: ${from}`;
      else what = `${reward}${tr("، ", ", ")}${giftModeWords(r.giftMode, tr)}`;
    } else if (scope && r.kind === "per_piece") {
      what = tr(`${reward} (على هالأصناف بس)`, `${reward} (on these products only)`);
    }
    parts.push(`${cond} ← ${what}`);
  }

  if (r.repeat) parts.push(tr(`بيتكرر كل ${th}`, `again every ${th}`));

  if (r.startDate && r.endDate) parts.push(tr(`من ${r.startDate} لـ ${r.endDate}`, `${r.startDate} to ${r.endDate}`));
  else if (r.startDate) parts.push(tr(`من ${r.startDate}`, `from ${r.startDate}`));
  else if (r.endDate) parts.push(tr(`لحد ${r.endDate}`, `until ${r.endDate}`));

  const days = DAY_ORDER.filter((d) => r.days.includes(d));
  const hours = r.fromTime && r.toTime ? tr(`من ${r.fromTime} لـ ${r.toTime}`, `${r.fromTime}–${r.toTime}`) : r.fromTime ? tr(`من ${r.fromTime}`, `from ${r.fromTime}`) : r.toTime ? tr(`لحد ${r.toTime}`, `until ${r.toTime}`) : "";
  if (days.length && days.length < 7) {
    const list = days.map((d) => tr(DAY_NAME[d]?.ar ?? "", DAY_NAME[d]?.en ?? "")).join(tr("، ", ", "));
    parts.push(`${days.length === 1 ? tr(`بس يوم ${list}`, `only on ${list}`) : tr(`بس أيام ${list}`, `only on ${list}`)}${hours ? ` ${hours}` : ""}`);
  } else if (hours) parts.push(tr(`كل يوم ${hours}`, `every day ${hours}`));

  if (r.audience === "first_order") parts.push(tr("لأول طلب للزبون بس", "first order only"));
  else if (r.audience === "tags") parts.push(tr(`لزبائن: ${nameList(r.audienceIds, names.tag, tr) || "…"}`, `for clients tagged: ${nameList(r.audienceIds, names.tag, tr) || "…"}`));
  else if (r.audience === "tiers") parts.push(tr(`لفئة: ${nameList(r.audienceIds, names.tier, tr) || "…"}`, `for tier: ${nameList(r.audienceIds, names.tier, tr) || "…"}`));

  if (r.limitPer !== "none") parts.push(tr(`${LIMIT_WORDS[r.limitPer].ar} لكل زبون`, `${LIMIT_WORDS[r.limitPer].en} per client`));
  if (r.maxUses > 0) parts.push(tr(`لأول ${r.maxUses} طلب بس`, `first ${r.maxUses} orders only`));
  if (!r.stacks) parts.push(tr("ما بيجتمع مع غيرو", "not combined with others"));
  return parts;
}

/** A short name when the owner doesn't type one (60 characters at most on the server). */
export function autoName(r: OfferBody, names: Names, lang: Lang): string {
  const tr: Tr = (a, e) => (lang === "ar" ? a : e);
  const th = thresholdWords(r, tr, lang);
  let s: string;
  if (linkedGift(r)) {
    const p = names.product(r.productIds[0] ?? "") ?? "";
    s = tr(`اشتري ${r.minQty} وخد ${r.giftQty} ${p}`, `Buy ${r.minQty} get ${r.giftQty} ${p}`);
  } else s = `${th}+ ← ${offerReward(r, tr, lang)}`;
  return s.trim().slice(0, 60);
}

/** Date helpers for the report chips (week starts on Saturday). */
const p2 = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export function rangeOf(k: "today" | "week" | "month" | "last_month"): { from: string; to: string } {
  const now = new Date();
  if (k === "today") return { from: iso(now), to: iso(now) };
  if (k === "week") {
    const back = (now.getDay() + 1) % 7; // days since Saturday
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    return { from: iso(s), to: iso(now) };
  }
  if (k === "month") return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
  return { from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(new Date(now.getFullYear(), now.getMonth(), 0)) };
}
