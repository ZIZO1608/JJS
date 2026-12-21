import { useState } from "react";
import { G } from "../../components/Glyph";
import { Modal } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import { giftModeWords, hintWords, rewardWords, setPick, type AppliedPromo, type GiftPick, type NextPromo } from "../../lib/promos";

/**
 * The automatic offers an order reached, for staff screens (new order, cashier, client requests):
 * money offers as one line each, gift offers with a "pick" button and what is still to pick.
 */
export function OffersBox({ applied, picks, onPicks, fmt, compact = false }: { applied: AppliedPromo[]; picks: GiftPick[]; onPicks: (p: GiftPick[]) => void; fmt: (n: number) => string; compact?: boolean }) {
  const { tr, pick } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  if (!applied.length) return null;
  const offer = applied.find((a) => a.id === open);
  return (
    <div className={`grid gap-1.5 rounded-xl border border-good/30 bg-good/5 ${compact ? "p-2" : "p-3"}`}>
      {applied.map((a) => {
        const choosable = a.kind === "gift" && a.giftMode !== "fixed";
        const picked = a.giftQty - a.giftMissing;
        return (
          <div key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <G n={a.kind === "gift" ? "gift" : "tag"} className="text-good" />
            <span className="min-w-0 flex-1 font-semibold">
              {pick(a)} <span className="font-normal text-muted">· {rewardWords(a, tr, fmt)}</span>
            </span>
            {a.amount > 0 && <span className="num ltr font-semibold text-good">−{fmt(a.amount)}</span>}
            {a.kind === "gift" && a.giftMode === "fixed" && (
              <span className="text-xs text-muted">
                {a.giftChoices[0] ? `${a.giftQty} × ${pick(a.giftChoices[0])}` : ""}
              </span>
            )}
            {choosable && (
              <button type="button" className={`btn min-h-[40px] px-3 py-1 text-xs ${a.giftMissing > 0 ? "btn-primary" : ""}`} onClick={() => setOpen(a.id)}>
                {a.giftMissing > 0 ? tr(`اختار الهدية (باقي ${a.giftMissing})`, `Pick the gift (${a.giftMissing} left)`) : tr(`${picked} مختارة · تغيير`, `${picked} picked · change`)}
              </button>
            )}
          </div>
        );
      })}
      {offer && <GiftPickerDialog offer={offer} picks={picks} onChange={onPicks} onClose={() => setOpen(null)} fmt={fmt} />}
    </div>
  );
}

/** "Add 3 more pieces and get 20 free": offers the order is close to. */
export function OfferHints({ next, fmt, max = 2 }: { next: NextPromo[]; fmt: (n: number) => string; max?: number }) {
  const { tr } = useI18n();
  if (!next.length) return null;
  return (
    <div className="grid gap-1">
      {next.slice(0, max).map((n) => (
        <p key={n.id} className="flex items-center gap-2 rounded-lg bg-brand/10 px-3 py-1.5 text-sm font-semibold text-brand-ink">
          <G n="sparkle" />
          {hintWords(n, tr, fmt)}
        </p>
      ))}
    </div>
  );
}

/** Choose the gift pieces of one offer: a stepper per product, never more than the offer gives. */
export function GiftPickerDialog({ offer, picks, onChange, onClose, fmt }: { offer: AppliedPromo; picks: GiftPick[]; onChange: (p: GiftPick[]) => void; onClose: () => void; fmt: (n: number) => string }) {
  const { tr, pick } = useI18n();
  const mine = picks.filter((p) => p.ruleId === offer.id);
  const used = mine.reduce((s, p) => s + p.qty, 0);
  const left = offer.giftQty - used;
  const qtyOf = (productId: string) => mine.find((p) => p.productId === productId)?.qty ?? 0;
  const set = (productId: string, qty: number) => onChange(setPick(picks, offer.id, productId, qty, offer.giftQty));
  /** Spread what is left over the choices, one by one. */
  const fillUp = () => {
    let next = picks;
    let n = left;
    let i = 0;
    const cs = offer.giftChoices;
    while (n > 0 && cs.length) {
      const c = cs[i % cs.length]!;
      const cur = next.find((p) => p.ruleId === offer.id && p.productId === c.productId)?.qty ?? 0;
      next = setPick(next, offer.id, c.productId, cur + 1, offer.giftQty);
      n--;
      i++;
    }
    onChange(next);
  };
  return (
    <Modal
      title={pick(offer)}
      onClose={onClose}
      footer={
        <>
          {left > 0 && (
            <button className="btn" onClick={fillUp}>
              {tr("وزّع الباقي", "Spread the rest")}
            </button>
          )}
          <button className="btn btn-primary" onClick={onClose}>
            {tr("تم", "Done")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-good/10 px-3 py-2 text-sm">
          <span className="font-semibold text-good">
            <G n="gift" /> {tr(`${offer.giftQty} قطعة هدية`, `${offer.giftQty} free pieces`)}
          </span>
          <span className={left > 0 ? "font-semibold text-brand-ink" : "text-muted"}>{left > 0 ? tr(`باقي ${left}`, `${left} left`) : tr("كلها مختارة", "All picked")}</span>
        </div>
        <p className="text-xs text-muted">{giftModeWords(offer.giftMode, tr)}</p>
        <div className="grid gap-2">
          {offer.giftChoices.map((c) => {
            const q = qtyOf(c.productId);
            return (
              <div key={c.productId} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${q ? "border-good/50 bg-good/5" : "border-line"}`}>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{pick(c)}</div>
                  <div className="num text-xs text-muted line-through">{fmt(c.unitPrice)}</div>
                </div>
                <div className="flex items-center overflow-hidden rounded-xl border border-line" dir="ltr">
                  <button type="button" className="grid h-10 w-10 place-items-center text-lg font-bold text-muted hover:bg-sunken disabled:opacity-30" disabled={!q} onClick={() => set(c.productId, q - 1)} aria-label={tr("نقّص", "Less")}>
                    −
                  </button>
                  <span className="num w-9 text-center font-semibold">{q}</span>
                  <button type="button" className="grid h-10 w-10 place-items-center text-lg font-bold text-muted hover:bg-sunken disabled:opacity-30" disabled={left <= 0} onClick={() => set(c.productId, q + 1)} aria-label={tr("زيد", "More")}>
                    +
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
