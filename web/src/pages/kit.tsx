/* Small building blocks shared by the menu, materials, purchasing, costing and settings screens. */
import { useState, type ReactNode } from "react";
import { G } from "../components/Glyph";
import { ConfirmDialog, Field, Modal, Select, TextInput } from "../components/ui";
import { ApiError, del } from "../lib/api";
import { UNIT_LABEL, currencyChoices, displayRate, money, num, qty as fmtQty, showsUsd, usd, type Currency } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useToast } from "../lib/toast";
import type { StockItem } from "../lib/types";

/** Run a save; field errors go to `setErrors`, other errors to a toast. Returns true when it worked. */
export function useSaver() {
  const { t, err, fieldErrors } = useI18n();
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true);
    setErrors({});
    try {
      await fn();
      toast(okText ?? t("common.saved"));
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.issues?.length) setErrors(fieldErrors(e));
      else toast(err(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { errors, busy, run, setErrors };
}

/** Arabic + English name inputs side by side. */
export function NameFields<T extends { nameAr: string; nameEn: string }>({ f, set, errors, idp }: { f: T; set: (v: T) => void; errors?: Record<string, string>; idp: string }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label={t("common.nameAr")} htmlFor={`${idp}-ar`} error={errors?.nameAr}>
        <TextInput id={`${idp}-ar`} dir="rtl" value={f.nameAr} onChange={(e) => set({ ...f, nameAr: e.target.value })} />
      </Field>
      <Field label={t("common.nameEn")} htmlFor={`${idp}-en`} error={errors?.nameEn}>
        <TextInput id={`${idp}-en`} dir="ltr" value={f.nameEn} onChange={(e) => set({ ...f, nameEn: e.target.value })} />
      </Field>
    </div>
  );
}

export function CurrencySelect({ value, onChange, id }: { value: Currency; onChange: (c: Currency) => void; id?: string }) {
  const { tr } = useI18n();
  return (
    <Select id={id} value={value} onChange={(e) => onChange(e.target.value as Currency)}>
      {currencyChoices(value).map((c) => (
        <option key={c} value={c}>
          {c === "USD" ? tr("دولار $", "USD $") : tr("ليرة سورية", "Syrian pound")}
        </option>
      ))}
    </Select>
  );
}

/**
 * An amount the books keep in USD but a person types: in Syrian pounds at today's rate while the
 * dollar is hidden (and a rate is known), else in dollars as before.
 */
export function usdEntry(lang: "ar" | "en") {
  const rate = showsUsd() ? null : displayRate();
  const shown = (usdValue: number) => (rate ? String(Math.round(usdValue * rate)) : String(usdValue));
  return {
    /** "$", or "ل.س" / "SYP" while typing in pounds. */
    unit: rate ? (lang === "ar" ? "ل.س" : "SYP") : "$",
    shown,
    /** The typed text back in USD (NaN when it is not a number); an untouched value keeps its stored USD exactly. */
    toUsd: (text: string, stored?: number) => {
      const n = num(text);
      if (!rate || Number.isNaN(n)) return n;
      if (stored !== undefined && text === shown(stored)) return stored;
      return Math.round((n / rate) * 10000) / 10000;
    },
  };
}

export function Check({ checked, onChange, children, disabled }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2 ${disabled ? "opacity-60" : ""}`}>
      <input type="checkbox" className="h-4 w-4 accent-ink" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** A number typed as text so people can clear it; empty → "". */
export function NumInput({ value, onChange, id, step = "any", min = 0, className = "", placeholder }: { value: string; onChange: (v: string) => void; id?: string; step?: string; min?: number; className?: string; placeholder?: string }) {
  return <TextInput id={id} inputMode="decimal" type="number" step={step} min={min} dir="ltr" className={`num ${className}`} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

const EXTRA_UNITS: Record<string, { ar: string; en: string }> = { pack: { ar: "عبوة", en: "pack" }, carton: { ar: "كرتونة", en: "carton" } };
export const unitOf = (code: string, lang: "ar" | "en") => UNIT_LABEL[code]?.[lang] ?? EXTRA_UNITS[code]?.[lang] ?? code;
/** Units a material can be counted in: kilo, box, piece. Older items may still carry another unit; it is shown as it is. */
export const MATERIAL_UNITS = ["kg", "box", "pc"] as const;

/** How a cost is typed: the whole amount paid, or the price of one unit. */
export type CostMode = "total" | "unit";

/** The unit cost from what was typed (a total is divided by the quantity). NaN when it cannot be worked out yet. */
export function unitCostFrom(mode: CostMode, value: string, qty: number) {
  const v = num(value);
  if (Number.isNaN(v) || v < 0) return NaN;
  if (mode === "unit") return v;
  return qty > 0 ? v / qty : NaN;
}

/**
 * Cost typed either as the total price or as the cost per unit, with the other one worked out live
 * ("5 kg, total 50,000 → 10,000 per kg"). Switching keeps the same money: the typed value is converted.
 */
export function CostInput({
  id,
  mode,
  value,
  qty,
  unit,
  currency,
  onChange,
}: {
  id: string;
  mode: CostMode;
  value: string;
  qty: number;
  unit: string;
  currency: Currency;
  onChange: (mode: CostMode, value: string) => void;
}) {
  const { tr, lang } = useI18n();
  const u = unitOf(unit, lang);
  const v = num(value);
  const hasQty = qty > 0;
  const round = (x: number) => String(currency === "SYP" ? Math.round(x) : +x.toFixed(4));
  const switchTo = (m: CostMode) => {
    if (m === mode) return;
    if (Number.isNaN(v) || !hasQty) return onChange(m, value);
    onChange(m, round(m === "unit" ? v / qty : v * qty));
  };
  let other: string | null = null;
  if (!Number.isNaN(v) && hasQty) other = mode === "total" ? tr(`= ${money(v / qty, currency, lang)} لكل ${u}`, `= ${money(v / qty, currency, lang)} per ${u}`) : tr(`= ${money(v * qty, currency, lang)} الإجمالي`, `= ${money(v * qty, currency, lang)} in total`);
  else if (mode === "total" && !hasQty) other = tr("اكتب الكمية لنحسب كلفة الوحدة", "Type the quantity to work out the unit cost");
  return (
    <div className="grid gap-1.5">
      <div className="inline-flex w-full rounded-lg bg-sunken p-0.5" role="radiogroup" aria-label={tr("طريقة إدخال السعر", "How the price is typed")}>
        {(["total", "unit"] as const).map((m) => (
          <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => switchTo(m)} className={`flex-1 rounded-md px-2 py-1.5 text-sm font-semibold ${mode === m ? "bg-surface text-ink shadow-sm" : "text-muted"}`}>
            {m === "total" ? tr("السعر الإجمالي", "Total price") : tr(`الكلفة للوحدة (${u})`, `Cost per unit (${u})`)}
          </button>
        ))}
      </div>
      <NumInput id={id} value={value} onChange={(x) => onChange(mode, x)} placeholder="0" />
      {other && <span className="text-xs text-muted num">{other}</span>}
    </div>
  );
}

/** Save / cancel footer for dialogs. */
export function DialogFooter({ onCancel, onSave, disabled, busy, saveLabel }: { onCancel: () => void; onSave: () => void; disabled?: boolean; busy?: boolean; saveLabel?: string }) {
  const { t } = useI18n();
  return (
    <>
      <button className="btn" onClick={onCancel}>
        {t("common.cancel")}
      </button>
      <button className="btn btn-primary" onClick={onSave} disabled={disabled || busy}>
        {busy ? t("common.saving") : (saveLabel ?? t("common.save"))}
      </button>
    </>
  );
}

export interface RecipeLine {
  itemId: string;
  /** As typed: in grams/ml when `small` is on, else in the item's own unit. */
  qty: string;
  /** Trim / loss %. */
  wastePct: string;
  /** Type grams instead of kg (or ml instead of litres). */
  small: boolean;
}

const canSmall = (unit?: string) => unit === "kg" || unit === "l";
const smallUnit = (unit: string, lang: "ar" | "en") => (unit === "kg" ? (lang === "ar" ? "غ" : "g") : lang === "ar" ? "مل" : "ml");
/** The line's quantity in the item's own unit (what the server stores). */
export const baseQty = (l: RecipeLine) => (l.small ? num(l.qty) / 1000 : num(l.qty));

/** Turn server recipe rows into editor lines; small kg/l amounts are shown in grams/ml. */
export function recipeLinesFrom(rows: { itemId: string; qty: number; wastePct?: number; unitCode?: string }[], items: StockItem[]): RecipeLine[] {
  return rows.map((r) => {
    const unit = r.unitCode ?? items.find((i) => i.id === r.itemId)?.unitCode;
    const small = canSmall(unit) && r.qty < 1;
    return { itemId: r.itemId, qty: String(small ? Math.round(r.qty * 1000 * 1000) / 1000 : r.qty), wastePct: r.wastePct ? String(r.wastePct) : "", small };
  });
}

/** Ingredients + packaging used for one unit (a product or an add-on). */
export function RecipeEditor({ lines, setLines, items, seeCost }: { lines: RecipeLine[]; setLines: (l: RecipeLine[]) => void; items: StockItem[]; seeCost: boolean }) {
  const { tr, pick, lang } = useI18n();
  const usable = items.filter((i) => i.kind !== "product" && i.active);
  const byId = new Map(items.map((i) => [i.id, i]));
  const lineCost = (l: RecipeLine) => (byId.get(l.itemId)?.avgCostUsd ?? 0) * (baseQty(l) || 0) * (1 + (num(l.wastePct) || 0) / 100);
  const total = lines.reduce((s, l) => s + lineCost(l), 0);
  const set = (i: number, patch: Partial<RecipeLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="rounded-xl border border-line">
      <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <span className="text-sm font-semibold">{tr("الوصفة (لقطعة واحدة)", "Recipe (for one piece)")}</span>
        {seeCost && (
          <span className="text-sm text-muted">
            {tr("الكلفة", "Cost")}: <span className="num ltr font-semibold text-ink">{usd(total)}</span>
          </span>
        )}
      </div>
      <div className="grid gap-2 p-3">
        {lines.length === 0 && <p className="text-sm text-faint">{tr("ما في مكوّنات بعد.", "No ingredients yet.")}</p>}
        {lines.length > 0 && (
          <div className="grid grid-cols-[1fr_8.5rem_4.5rem_auto] gap-2 text-xs text-faint">
            <span>{tr("المادة", "Item")}</span>
            <span>{tr("الكمية", "Qty")}</span>
            <span>{tr("هدر %", "Waste %")}</span>
            <span />
          </div>
        )}
        {lines.map((l, i) => {
          const it = byId.get(l.itemId);
          const small = canSmall(it?.unitCode);
          return (
            <div key={i} className="grid grid-cols-[1fr_8.5rem_4.5rem_auto] items-center gap-2">
              <Select aria-label={tr("المادة", "Item")} value={l.itemId} onChange={(e) => set(i, { itemId: e.target.value, small: canSmall(byId.get(e.target.value)?.unitCode) })}>
                <option value="">{tr("اختر مادة…", "Choose an item…")}</option>
                <optgroup label={tr("مكوّنات", "Ingredients")}>
                  {usable
                    .filter((x) => x.kind === "ingredient")
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {pick(x)}
                      </option>
                    ))}
                </optgroup>
                <optgroup label={tr("تغليف", "Packaging")}>
                  {usable
                    .filter((x) => x.kind === "packaging")
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {pick(x)}
                      </option>
                    ))}
                </optgroup>
              </Select>
              <div className="flex items-center gap-1">
                <NumInput value={l.qty} onChange={(v) => set(i, { qty: v })} className="min-w-0" />
                {it && small ? (
                  <button
                    type="button"
                    className="btn btn-ghost shrink-0 px-1.5 py-1 text-xs"
                    title={tr("بدّل الوحدة", "Switch unit")}
                    onClick={() => {
                      const q = num(l.qty);
                      set(i, { small: !l.small, qty: Number.isFinite(q) && l.qty !== "" ? String(l.small ? q / 1000 : Math.round(q * 1000 * 1000) / 1000) : l.qty });
                    }}
                  >
                    {l.small ? smallUnit(it.unitCode, lang) : unitOf(it.unitCode, lang)} <G n="swap" />
                  </button>
                ) : (
                  <span className="shrink-0 px-1 text-xs text-faint">{it ? unitOf(it.unitCode, lang) : ""}</span>
                )}
              </div>
              <NumInput value={l.wastePct} onChange={(v) => set(i, { wastePct: v })} placeholder="0" />
              <button className="btn btn-ghost btn-danger px-2 py-1" aria-label={tr("حذف السطر", "Remove line")} onClick={() => setLines(lines.filter((_, j) => j !== i))}>
                <G n="x" />
              </button>
              {seeCost && it && baseQty(l) > 0 && (
                <span className="col-span-4 -mt-1 text-xs text-faint">
                  {fmtQty(baseQty(l))} {unitOf(it.unitCode, lang)}
                  {num(l.wastePct) > 0 && ` + ${num(l.wastePct)}%`} × <span className="num ltr">{usd(it.avgCostUsd)}</span> = <span className="num ltr">{usd(lineCost(l))}</span>
                </span>
              )}
            </div>
          );
        })}
        <button className="btn btn-ghost w-fit px-2 py-1 text-sm" onClick={() => setLines([...lines, { itemId: "", qty: "", wastePct: "", small: false }])}>
          {tr("+ مكوّن", "+ Ingredient")}
        </button>
      </div>
    </div>
  );
}

export const recipeBody = (lines: RecipeLine[]) =>
  lines.filter((l) => l.itemId && baseQty(l) > 0).map((l) => ({ itemId: l.itemId, qty: Math.round(baseQty(l) * 100000) / 100000, wastePct: num(l.wastePct) > 0 ? num(l.wastePct) : 0 }));

/** A simple confirm-like dialog with any body and a primary action. */
export function ActionDialog({ title, children, onClose, onSave, disabled, busy, saveLabel, wide }: { title: string; children: ReactNode; onClose: () => void; onSave: () => void; disabled?: boolean; busy?: boolean; saveLabel?: string; wide?: boolean }) {
  return (
    <Modal title={title} onClose={onClose} wide={wide} footer={<DialogFooter onCancel={onClose} onSave={onSave} disabled={disabled} busy={busy} saveLabel={saveLabel} />}>
      <div className="grid gap-3">{children}</div>
    </Modal>
  );
}

/** Edit/Delete buttons for a table row. */
export function RowActions({ onEdit, onDelete, canEdit, canDelete, extra }: { onEdit?: () => void; onDelete?: () => void; canEdit: boolean; canDelete: boolean; extra?: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end gap-1 whitespace-nowrap">
      {extra}
      {canEdit && onEdit && (
        <button className="btn btn-ghost px-2 py-1 text-sm" onClick={(e) => (e.stopPropagation(), onEdit())}>
          {t("common.edit")}
        </button>
      )}
      {canDelete && onDelete && (
        <button className="btn btn-ghost btn-danger px-2 py-1 text-sm" onClick={(e) => (e.stopPropagation(), onDelete())}>
          {t("common.delete")}
        </button>
      )}
    </div>
  );
}

/** "Delete X?" → DELETE path → toast → onDone. */
export function DeleteConfirm({ name, path, onClose, onDone }: { name: string; path: string; onClose: () => void; onDone: () => void }) {
  const { t, err } = useI18n();
  const toast = useToast();
  return (
    <ConfirmDialog
      text={t("common.confirmDelete", { name })}
      onClose={onClose}
      onConfirm={async () => {
        try {
          await del(path);
          toast(t("common.deleted"));
          onClose();
          onDone();
        } catch (e) {
          toast(err(e), "error");
          onClose();
        }
      }}
    />
  );
}
