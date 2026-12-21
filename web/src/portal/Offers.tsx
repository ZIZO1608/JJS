/**
 * Automatic offers in the client portal: today's offers on the home page, the nudge while browsing the menu,
 * the offers the cart reached and the gift picker. Wording comes from lib/promos so it matches the shop screens.
 */
import { Link } from "react-router-dom";
import { G, GlyphBadge, type GlyphName } from "../components/Glyph";
import type { Currency } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { hintWords, rewardWords, setPick, type AppliedPromo, type GiftPick, type NextPromo, type PromoKind } from "../lib/promos";
import { useData } from "../lib/useData";
import { Sheet, useMoney } from "./shared";

/** One open offer from GET /portal/offers. */
export interface OfferRow {
  id: string;
  kind: PromoKind;
  nameAr: string;
  nameEn: string;
  trigger: "pieces" | "amount";
  minQty: number;
  minAmount: number;
  currency: Currency;
  amountPerPiece: number;
  pct: number;
  amountOff: number;
  repeat: boolean;
  giftQty: number;
  giftMode: "client" | "staff" | "fixed";
  gifts: { id: string; nameAr: string; nameEn: string }[];
  products: { id: string; nameAr: string; nameEn: string }[];
  categories: { id: string; nameAr: string; nameEn: string }[];
  endDate: string;
  days: number[];
  fromTime: string;
  toTime: string;
  firstOrder: boolean;
  once: "none" | "once" | "day" | "week" | "month";
}

/** A gift line of the quote: free, from an offer. */
export interface GiftLine {
  productId: string;
  nameAr: string;
  nameEn: string;
  qty: number;
  lineTotal: number;
  gift?: string | null;
}

const DAYS_AR = ["الأحد", "الاتنين", "التلاتا", "الأربعا", "الخميس", "الجمعة", "السبت"];
const DAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const kindIcon = (p: { kind: PromoKind; pct: number }): GlyphName => (p.kind === "gift" ? "gift" : p.pct > 0 ? "percent" : "tag");

/** An offer in plain words: what you get, what you have to do, and when. */
export function useOfferWords() {
  const { tr, pick, lang } = useI18n();
  const m = useMoney();
  const names = (list: { nameAr: string; nameEn: string }[], max = 2) => {
    const shown = list.slice(0, max).map((x) => pick(x)).join(tr("، ", ", "));
    return list.length > max ? tr(`${shown} و${list.length - max} غيرهن`, `${shown} +${list.length - max} more`) : shown;
  };
  return (o: OfferRow) => {
    const fmt = (n: number) => m(n, o.currency);
    const reward = rewardWords({ kind: o.kind, giftQty: o.giftQty, pct: o.pct, perPiece: o.amountPerPiece, amountOff: o.amountOff }, tr, fmt);
    const scope = [...o.products, ...o.categories];
    const on = scope.length ? tr(` من ${names(scope)}`, ` of ${names(scope)}`) : "";
    const condition =
      o.trigger === "amount"
        ? tr(`طلب بـ ${fmt(o.minAmount)} أو أكتر${on}`, `An order of ${fmt(o.minAmount)} or more${on}`)
        : o.minQty <= 1
          ? tr(`أي طلب${on}`, `Any order${on}`)
          : tr(`${o.minQty} قطعة أو أكتر${on}`, `${o.minQty} pieces or more${on}`);
    const when: string[] = [];
    if (o.days.length && o.days.length < 7) when.push(o.days.map((d) => (lang === "ar" ? DAYS_AR : DAYS_EN)[d] ?? "").join(tr("، ", ", ")));
    if (o.fromTime && o.toTime) when.push(tr(`من ${o.fromTime} لـ ${o.toTime}`, `${o.fromTime}–${o.toTime}`));
    if (o.endDate) {
      const d = new Date(`${o.endDate}T00:00:00`);
      if (!Number.isNaN(d.getTime())) when.push(tr(`لحد ${d.toLocaleDateString("ar-SY-u-nu-latn", { day: "numeric", month: "long" })}`, `Until ${d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`));
    }
    if (o.firstOrder) when.push(tr("لأول طلب إلك", "Your first order"));
    if (o.once === "once") when.push(tr("مرة وحدة بس", "Once only"));
    if (o.once === "day") when.push(tr("مرة باليوم", "Once a day"));
    if (o.once === "week") when.push(tr("مرة بالأسبوع", "Once a week"));
    if (o.once === "month") when.push(tr("مرة بالشهر", "Once a month"));
    if (o.repeat && o.trigger === "pieces" && o.minQty > 1) when.push(tr(`بتتكرر مع كل ${o.minQty} قطعة`, `Again for every ${o.minQty} pieces`));
    let gifts = "";
    if (o.kind === "gift") {
      if (o.giftMode === "staff") gifts = tr("المحل بينقيلك الهدية", "The shop picks your gift");
      else if (o.giftMode === "client") gifts = tr(`إنت بتختار من: ${names(o.gifts, 3)}`, `You pick from: ${names(o.gifts, 3)}`);
      else gifts = names(o.gifts, 3);
    }
    return { reward, condition, when, gifts };
  };
}

/** Home: "Today's offers", hidden when there are none. */
export function TodayOffers() {
  const { tr, pick } = useI18n();
  const { data } = useData<{ rows: OfferRow[] }>("/portal/offers");
  const words = useOfferWords();
  const rows = data?.rows ?? [];
  if (!rows.length) return null;
  return (
    <section className="card overflow-hidden rounded-3xl">
      <div className="flex items-center gap-3 border-b border-line bg-good/5 px-5 py-3.5">
        <GlyphBadge n="sparkle" tone="good" />
        <h2 className="flex-1 text-lg font-bold">{tr("عروض اليوم", "Today's offers")}</h2>
        <span className="rounded-full bg-good/15 px-2.5 py-0.5 text-xs font-bold text-good num">{rows.length}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((o) => {
          const w = words(o);
          return (
            <li key={o.id}>
              <Link to="/portal/order" className="flex items-start gap-3 px-5 py-3.5 transition-colors active:bg-sunken">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-xl ${o.kind === "gift" ? "bg-good/10 text-good" : "bg-brand/10 text-brand"}`} aria-hidden>
                  <G n={kindIcon(o)} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-bold leading-snug">{pick(o) || w.reward}</span>
                  <span className="block text-sm text-muted">
                    {w.condition} <span aria-hidden>{tr("←", "→")}</span> <span className="font-semibold text-ink">{w.reward}</span>
                  </span>
                  {w.gifts && <span className="mt-0.5 block text-xs text-muted">{w.gifts}</span>}
                  {w.when.length > 0 && (
                    <span className="mt-1.5 flex flex-wrap gap-1.5">
                      {w.when.map((x) => (
                        <span key={x} className="inline-flex items-center gap-1 rounded-full bg-sunken px-2 py-0.5 text-[11px] font-semibold text-muted">
                          <G n="clock" /> {x}
                        </span>
                      ))}
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Above "View cart": the offer just reached, the gift still to pick, or how close the next offer is. */
export function OfferNudge({
  won,
  toPick,
  next,
  offers,
  currency,
  onPick,
}: {
  won: AppliedPromo | null;
  toPick: AppliedPromo | null;
  next: NextPromo | null;
  offers: OfferRow[];
  currency: Currency;
  onPick: (ruleId: string) => void;
}) {
  const { tr } = useI18n();
  const m = useMoney();
  const fmt = (n: number) => m(n, currency);
  if (won) {
    const askPick = won.kind === "gift" && won.giftMode === "client" && won.giftMissing > 0;
    return (
      <div key={`won-${won.id}`} role="status" className="portal-pop mx-auto mb-2 flex w-full max-w-xl items-center gap-3 rounded-2xl bg-good px-4 py-2.5 text-white shadow-lg">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/20 text-lg" aria-hidden>
          <G n="party" />
        </span>
        <span className="min-w-0 flex-1 text-sm font-bold leading-snug">{tr(`ربحت ${rewardWords(won, tr, fmt)}!`, `You got ${rewardWords(won, tr, fmt)}!`)}</span>
        {askPick && (
          <button className="min-h-10 shrink-0 rounded-full bg-white px-3.5 text-sm font-bold text-good active:scale-95" onClick={() => onPick(won.id)}>
            {tr("اختار", "Pick")}
          </button>
        )}
      </div>
    );
  }
  if (toPick) {
    return (
      <button onClick={() => onPick(toPick.id)} className="mx-auto mb-2 flex w-full max-w-xl items-center gap-3 rounded-2xl border-2 border-good bg-surface px-4 py-2.5 text-start shadow-lg active:scale-[0.99]">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-good/15 text-lg text-good" aria-hidden>
          <G n="gift" />
        </span>
        <span className="min-w-0 flex-1 text-sm font-bold leading-snug">
          {tr(`اختار هديتك: باقي ${toPick.giftMissing} قطعة`, `Pick your gift: ${toPick.giftMissing} left`)}
        </span>
        <span className="shrink-0 rounded-full bg-good px-3 py-1.5 text-xs font-bold text-white">{tr("اختار", "Pick")}</span>
      </button>
    );
  }
  if (!next) return null;
  const rule = offers.find((o) => o.id === next.id);
  const need = next.trigger === "pieces" && rule && rule.minQty > 1 ? rule.minQty : 0;
  const part = need ? Math.max(0.04, Math.min(1, (need - next.missingQty) / need)) : 0;
  return (
    <div className="mx-auto mb-2 w-full max-w-xl rounded-2xl bg-brand px-4 py-2.5 text-white shadow-lg">
      <div className="flex items-center gap-2 text-sm font-bold">
        <G n={next.kind === "gift" ? "gift" : "target"} className="shrink-0" />
        <span className="min-w-0 flex-1 leading-snug">{hintWords(next, tr, fmt)}</span>
      </div>
      {need > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/25" role="progressbar" aria-valuenow={need - next.missingQty} aria-valuemax={need}>
            <div className="h-full rounded-full bg-white transition-[width] duration-500" style={{ width: `${part * 100}%` }} />
          </div>
          <span className="shrink-0 text-xs font-bold num">
            {need - next.missingQty}/{need}
          </span>
        </div>
      )}
    </div>
  );
}

/** Pick the gift pieces of one offer: steppers per choice, how many are left, and a spread button. */
export function GiftPickerSheet({ promo, picks, currency, onChange, onClose }: { promo: AppliedPromo; picks: GiftPick[]; currency: Currency; onChange: (p: GiftPick[]) => void; onClose: () => void }) {
  const { tr, pick } = useI18n();
  const m = useMoney();
  const mine = picks.filter((p) => p.ruleId === promo.id);
  const used = mine.reduce((s, p) => s + p.qty, 0);
  const left = Math.max(0, promo.giftQty - used);
  const qtyOf = (productId: string) => mine.find((p) => p.productId === productId)?.qty ?? 0;
  const set = (productId: string, qty: number) => onChange(setPick(picks, promo.id, productId, qty, promo.giftQty));
  const spread = () => {
    const n = promo.giftChoices.length;
    if (!n) return;
    const base = Math.floor(promo.giftQty / n);
    const extra = promo.giftQty % n;
    const others = picks.filter((p) => p.ruleId !== promo.id);
    const mineNew = promo.giftChoices.map((c, i) => ({ ruleId: promo.id, productId: c.productId, qty: base + (i < extra ? 1 : 0) })).filter((p) => p.qty > 0);
    onChange([...others, ...mineNew]);
  };
  const clear = () => onChange(picks.filter((p) => p.ruleId !== promo.id));
  return (
    <Sheet
      title={tr("اختار هديتك", "Pick your gift")}
      onClose={onClose}
      footer={
        <button className="btn btn-primary w-full !py-3.5 text-base" onClick={onClose}>
          <G n="check" /> {left > 0 ? tr(`تمام (باقي ${left})`, `Done (${left} left)`) : tr("تمام", "Done")}
        </button>
      }
    >
      <div className="rounded-2xl bg-good/10 p-4">
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-good text-xl text-white" aria-hidden>
            <G n="gift" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="font-bold">{tr(`${promo.giftQty} قطعة هدية`, `${promo.giftQty} free pieces`)}</div>
            <div className="truncate text-xs text-muted">{pick(promo)}</div>
          </div>
        </div>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-good/20" role="progressbar" aria-valuenow={used} aria-valuemax={promo.giftQty}>
          <div className="h-full rounded-full bg-good transition-[width] duration-300" style={{ width: `${promo.giftQty ? (used / promo.giftQty) * 100 : 0}%` }} />
        </div>
        <div className="mt-1.5 flex items-center justify-between text-sm">
          <span className="font-semibold num">{tr(`اخترت ${used} من ${promo.giftQty}`, `${used} of ${promo.giftQty} picked`)}</span>
          {left > 0 ? <span className="font-bold text-good num">{tr(`باقي ${left}`, `${left} left`)}</span> : <span className="font-bold text-good"><G n="check" /> {tr("كملت", "All set")}</span>}
        </div>
        <div className="mt-3 flex gap-2">
          {promo.giftChoices.length > 1 && (
            <button className="btn min-h-10 flex-1 !rounded-full !bg-surface" onClick={spread}>
              <G n="share" /> {tr("وزّع عليهم", "Spread evenly")}
            </button>
          )}
          {used > 0 && (
            <button className="btn min-h-10 !rounded-full !bg-surface text-muted" onClick={clear}>
              <G n="undo" /> {tr("امسح", "Clear")}
            </button>
          )}
        </div>
      </div>

      <ul className="mt-4 grid gap-2">
        {promo.giftChoices.map((c) => {
          const n = qtyOf(c.productId);
          return (
            <li key={c.productId} className={`flex items-center gap-3 rounded-2xl border-2 p-3 ${n > 0 ? "border-good bg-good/5" : "border-line"}`}>
              <div className="min-w-0 flex-1">
                <div className="font-semibold leading-snug">{pick(c)}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
                  {c.unitPrice > 0 && <s className="text-faint num ltr">{m(c.unitPrice, currency)}</s>}
                  <span className="font-bold text-good">{tr("ببلاش", "Free")}</span>
                </div>
                {left > 0 && (
                  <button className="mt-1 min-h-10 rounded-full px-1 text-xs font-bold text-brand-ink" onClick={() => set(c.productId, n + left)}>
                    {tr(`حط الباقي (${left}) من هاد`, `All ${left} left of this`)}
                  </button>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button className="grid h-10 w-10 place-items-center rounded-full bg-sunken text-lg disabled:opacity-30" disabled={n === 0} onClick={() => set(c.productId, n - 1)} aria-label={tr("نقّص", "Less")}>
                  <G n="minus" />
                </button>
                <span className="w-8 text-center text-lg font-bold num">{n}</span>
                <button className="grid h-10 w-10 place-items-center rounded-full bg-good text-lg text-white disabled:opacity-30" disabled={left === 0} onClick={() => set(c.productId, n + 1)} aria-label={tr("زيد", "More")}>
                  <G n="plus" />
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}

/** In the cart: the offers reached (gifts and money off) and the ones close to being reached. */
export function PromosBox({ applied, next, giftLines, currency, onPick }: { applied: AppliedPromo[]; next: NextPromo[]; giftLines: GiftLine[]; currency: Currency; onPick: (ruleId: string) => void }) {
  const { tr, pick } = useI18n();
  const m = useMoney();
  const fmt = (n: number) => m(n, currency);
  if (!applied.length && !next.length) return null;
  return (
    <div className="mt-5 grid gap-2">
      {applied.map((p) => {
        if (p.kind !== "gift") {
          return (
            <div key={p.id} className="flex items-center gap-3 rounded-2xl border border-good/30 bg-good/10 p-3">
              <GlyphBadge n={kindIcon(p)} tone="good" className="!bg-surface" />
              <div className="min-w-0 flex-1">
                <div className="font-bold text-good">{rewardWords(p, tr, fmt)}</div>
                <div className="truncate text-xs text-muted">{pick(p)}</div>
              </div>
              {p.amount > 0 && (
                <div className="shrink-0 text-end text-sm">
                  <div className="text-xs text-muted">{tr("وفّرت", "You save")}</div>
                  <div className="font-bold text-good num ltr">{fmt(p.amount)}</div>
                </div>
              )}
            </div>
          );
        }
        const lines = giftLines.filter((l) => l.gift === p.id);
        return (
          <div key={p.id} className="rounded-2xl border border-good/30 bg-good/10 p-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-good text-lg text-white" aria-hidden>
                <G n="gift" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-bold text-good">{tr(`ربحت ${p.giftQty} قطعة هدية`, `You got ${p.giftQty} free ${p.giftQty === 1 ? "piece" : "pieces"}`)}</div>
                <div className="truncate text-xs text-muted">{pick(p)}</div>
              </div>
            </div>
            {p.giftMode === "staff" && (
              <p className="mt-2 flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-sm">
                <G n="store" className="shrink-0 text-good" /> {tr("المحل رح يختارلك الهدية", "The shop will pick your gift")}
              </p>
            )}
            {p.giftMode === "fixed" && lines.length > 0 && (
              <p className="mt-2 rounded-xl bg-surface px-3 py-2 text-sm">
                <G n="check" className="text-good" /> {tr("مضافة لطلبك:", "Included:")} {lines.map((l) => `${l.qty}× ${pick(l)}`).join(tr("، ", ", "))}
              </p>
            )}
            {p.giftMode === "client" &&
              (p.giftMissing > 0 ? (
                <button className="btn btn-primary mt-2.5 w-full !py-3" onClick={() => onPick(p.id)}>
                  <G n="gift" /> {p.giftMissing === p.giftQty ? tr(`اختار هديتك (${p.giftQty} قطعة)`, `Pick your gift (${p.giftQty} pieces)`) : tr(`كمّل اختيار هديتك · باقي ${p.giftMissing}`, `Finish picking · ${p.giftMissing} left`)}
                </button>
              ) : (
                <div className="mt-2 flex items-center gap-2 rounded-xl bg-surface px-3 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">{lines.map((l) => `${l.qty}× ${pick(l)}`).join(tr("، ", ", "))}</span>
                  <button className="min-h-10 shrink-0 px-1 text-sm font-bold text-brand-ink" onClick={() => onPick(p.id)}>
                    <G n="pencil" /> {tr("غيّر", "Change")}
                  </button>
                </div>
              ))}
          </div>
        );
      })}
      {next.slice(0, 2).map((n) => (
        <div key={n.id} className="flex items-center gap-3 rounded-2xl border border-brand/40 bg-brand/10 p-3 text-sm">
          <G n={n.kind === "gift" ? "gift" : "target"} className="shrink-0 text-lg text-brand" />
          <span className="min-w-0 flex-1 font-bold leading-snug">{hintWords(n, tr, fmt)}</span>
        </div>
      ))}
    </div>
  );
}
