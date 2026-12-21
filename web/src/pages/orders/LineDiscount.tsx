import { useState } from "react";
import { Modal } from "../../components/ui";
import { fromTyped, money, num, toTyped, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { G, type GlyphName } from "../../components/Glyph";

/** A discount on one cart line: a percentage, an amount off each piece, or a new price for each piece. */
export interface LineDiscount {
  kind: "pct" | "off" | "price";
  value: number;
}

const PCT_CHIPS = [5, 10, 15, 20, 25, 50];

/** What the discount takes off one piece; mirrors the server (services/orders.ts). */
export function offEach(d: LineDiscount | null | undefined, unitPrice: number) {
  if (!d || !(d.value > 0)) return 0;
  if (d.kind === "pct") return (unitPrice * Math.min(100, d.value)) / 100;
  if (d.kind === "off") return Math.min(unitPrice, d.value);
  return Math.max(0, unitPrice - d.value);
}

/** The small coloured tag a discounted line wears: "−10%", a gift icon, "−2,000", "@15,000". */
export function DiscountTag({ d, currency }: { d: LineDiscount; currency: Currency }) {
  const { lang } = useI18n();
  const text = d.kind === "pct" ? (d.value >= 100 ? <G n="gift" /> : `−${d.value}%`) : d.kind === "off" ? `−${money(d.value, currency, lang)}` : `@${money(d.value, currency, lang)}`;
  return <span className="num ltr inline-block rounded-full bg-good/15 px-2 py-0.5 text-[11px] font-bold text-good">{text}</span>;
}

export function LineDiscountDialog({
  name,
  unitPrice,
  qty,
  freeQty,
  currency,
  initial,
  onApply,
  onClose,
}: {
  name: string;
  unitPrice: number;
  qty: number;
  freeQty: number;
  currency: Currency;
  initial: LineDiscount | null;
  onApply: (d: LineDiscount | null) => void;
  onClose: () => void;
}) {
  const { tr, lang } = useI18n();
  const [kind, setKind] = useState<LineDiscount["kind"]>(initial?.kind ?? "pct");
  const [text, setText] = useState(initial ? String(initial.kind === "pct" ? initial.value : toTyped(initial.value, currency)) : "");
  const m = (n: number) => money(n, currency, lang);

  // amounts are typed in the currency on screen, and kept in the order's
  const typedValue = num(text);
  const value = kind === "pct" ? typedValue : fromTyped(typedValue, currency);
  const typed = text.trim() !== "";
  const problem = !typed
    ? null
    : Number.isNaN(value) || value < 0
      ? tr("اكتب رقم صحيح", "Type a valid number")
      : kind === "pct" && value > 100
        ? tr("النسبة لازم تكون من 0 لـ 100", "The percentage must be from 0 to 100")
        : kind === "off" && typedValue > toTyped(unitPrice, currency) + 0.001
          ? tr("الحسم أكبر من سعر القطعة", "That is more than the piece's price")
          : kind === "price" && typedValue > toTyped(unitPrice, currency) + 0.001
            ? tr("السعر الجديد أعلى من السعر الأصلي", "The new price is above the normal price")
            : null;
  const d: LineDiscount | null = typed && !problem && value >= 0 ? { kind, value } : null;
  const off = offEach(d, unitPrice);
  const paid = Math.max(0, qty - freeQty);
  const newUnit = Math.max(0, unitPrice - off);
  const saving = off * paid;
  const pctOf = unitPrice > 0 ? Math.round((off / unitPrice) * 100) : 0;

  const modes: { k: LineDiscount["kind"]; ar: string; en: string; icon: GlyphName }[] = [
    { k: "pct", ar: "نسبة", en: "Percent", icon: "percent" },
    { k: "off", ar: "حسم عالقطعة", en: "Off each", icon: "minus" },
    { k: "price", ar: "سعر جديد", en: "New price", icon: "pencil" },
  ];

  return (
    <Modal
      title={`${tr("خصم على", "Discount on")} ${name}`}
      onClose={onClose}
      footer={
        <>
          {initial && (
            <button type="button" className="btn btn-ghost me-auto text-bad" onClick={() => onApply(null)}>
              {tr("شيل الخصم", "Remove discount")}
            </button>
          )}
          <button type="button" className="btn" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button type="button" className="btn btn-primary" disabled={!!problem || (typed && !d) || (!typed && !initial)} onClick={() => onApply(d && off > 0 ? d : null)}>
            {tr("طبّق", "Apply")}
          </button>
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-sm text-muted">
          {tr("سعر القطعة", "Piece price")} <b className="num ltr text-ink">{m(unitPrice)}</b> · ×<span className="num">{qty}</span>
          {freeQty > 0 && (
            <span className="text-good">
              {" "}
              ({tr("منها مجاني", "free")} <span className="num">{freeQty}</span>)
            </span>
          )}
        </p>

        <div className="grid grid-cols-3 gap-1 rounded-xl bg-sunken p-1" role="radiogroup" aria-label={tr("نوع الخصم", "Discount type")}>
          {modes.map((x) => (
            <button
              key={x.k}
              type="button"
              role="radio"
              aria-checked={kind === x.k}
              onClick={() => {
                setKind(x.k);
                setText("");
              }}
              className={`rounded-lg px-2 py-2 text-sm font-bold transition-all ${kind === x.k ? "bg-surface text-brand shadow-sm" : "text-muted hover:text-ink"}`}
            >
              <G n={x.icon} className="me-1 opacity-70" />
              {tr(x.ar, x.en)}
            </button>
          ))}
        </div>

        {kind === "pct" && (
          <div className="flex flex-wrap gap-2">
            {PCT_CHIPS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setText(String(p))}
                className={`num rounded-full border px-3 py-1 text-sm font-bold transition-all active:scale-95 ${typed && value === p ? "border-brand bg-brand text-bg" : "border-line hover:border-brand hover:text-brand"}`}
              >
                {p}%
              </button>
            ))}
            <button
              type="button"
              onClick={() => setText("100")}
              className={`rounded-full border px-3 py-1 text-sm font-bold transition-all active:scale-95 ${typed && value === 100 ? "border-good bg-good text-bg" : "border-line hover:border-good hover:text-good"}`}
            >
              <G n="gift" /> {tr("هدية", "Gift")}
            </button>
          </div>
        )}

        <label className="grid gap-1">
          <span className="text-sm font-semibold">
            {kind === "pct" ? tr("النسبة %", "Percent %") : kind === "off" ? tr("كم تحسم من كل قطعة؟", "How much off each piece?") : tr("السعر الجديد للقطعة", "New price for each piece")}
          </span>
          <input
            className="input num ltr text-lg"
            dir="ltr"
            inputMode="decimal"
            placeholder={kind === "price" ? String(toTyped(unitPrice, currency)) : "0"}
            value={text}
            aria-invalid={!!problem}
            onChange={(e) => setText(e.target.value)}
          />
          {problem && <span className="text-xs font-semibold text-bad">{problem}</span>}
        </label>

        <div className={`rounded-2xl border p-3 transition-colors ${saving > 0 ? "border-good/40 bg-good/10" : "border-line bg-sunken"}`}>
          <div className="grid grid-cols-[1fr_auto] items-baseline gap-x-3 gap-y-1 text-sm">
            <span className="text-muted">{tr("القطعة", "Each")}</span>
            <span className="num ltr text-end">
              {off > 0 && <s className="me-2 text-faint">{m(unitPrice)}</s>}
              <b>{m(newUnit)}</b>
            </span>
            <span className="text-muted">{tr("السطر", "Line")}</span>
            <span className="num ltr text-end">
              {off > 0 && <s className="me-2 text-faint">{m(unitPrice * paid)}</s>}
              <b>{m(newUnit * paid)}</b>
            </span>
          </div>
          {saving > 0 && (
            <p className="mt-2 text-center font-bold text-good">
              <G n="party" /> {tr("وفّر الزبون", "The client saves")} <span className="num ltr">{m(saving)}</span>
              {kind !== "pct" && pctOf > 0 && <span className="num ms-1 text-xs opacity-80">({pctOf}%)</span>}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
