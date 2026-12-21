import { useEffect, useMemo, useState, type ReactNode } from "react";
import { G, GlyphBadge, type GlyphName } from "../../components/Glyph";
import { Field, Modal, Select, TextInput } from "../../components/ui";
import { ApiError, post, put } from "../../lib/api";
import { money, showsUsd, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { GiftMode, PromoKind } from "../../lib/promos";
import { useToast } from "../../lib/toast";
import type { Category, CatalogProduct, Named } from "../../lib/types";
import {
  autoName,
  BLANK,
  DAY_NAME,
  DAY_ORDER,
  LIMIT_WORDS,
  offerSentence,
  TEMPLATES,
  WHERE,
  type AppliesTo,
  type Audience,
  type LimitPer,
  type OfferBody,
  type OfferRule,
  type TemplateKey,
} from "./offerModel";
import { useOfferNames } from "./useOfferNames";

/* ---------- small building blocks ---------- */

/** A row of choices that look like buttons (40px tall, wrap on phones). */
function Choice<K extends string>({ value, onChange, options, label }: { value: K; onChange: (k: K) => void; options: { key: K; label: string; icon?: GlyphName }[]; label: string }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(o.key)}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold transition ${on ? "border-brand bg-brand/10 text-brand" : "border-line bg-surface text-ink hover:border-brand/50"}`}
          >
            {o.icon && <G n={o.icon} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** An on/off switch with a title and one line explaining it. */
function Toggle({ on, onChange, title, hint }: { on: boolean; onChange: (v: boolean) => void; title: string; hint?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-10 w-full items-center gap-3 rounded-lg text-start">
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? "bg-brand" : "bg-line"}`} aria-hidden>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${on ? "end-0.5" : "start-0.5"}`} />
      </span>
    </button>
  );
}

/** One part of the editor. Optional parts fold away and show what they hold. */
function Section({ icon, title, hint, children, optional, summary, startOpen = true }: { icon: GlyphName; title: string; hint?: string; children: ReactNode; optional?: boolean; summary?: string; startOpen?: boolean }) {
  const { tr } = useI18n();
  const [open, setOpen] = useState(startOpen || !optional);
  const head = (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand/10 text-brand" aria-hidden>
        <G n={icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">
          {title}
          {optional && <span className="ms-2 text-xs font-medium text-faint">{tr("اختياري", "optional")}</span>}
        </span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
        {optional && !open && <span className="mt-0.5 block text-sm font-semibold text-brand">{summary || tr("بلا", "None")}</span>}
      </span>
    </span>
  );
  return (
    <section className="rounded-xl border border-line p-3 sm:p-4">
      {optional ? (
        <button type="button" className="flex min-h-10 w-full items-start gap-2 text-start" aria-expanded={open} onClick={() => setOpen(!open)}>
          {head}
          <span className="mt-1 text-sm font-semibold text-muted">{open ? tr("سكّر", "Close") : tr("عدّل", "Change")}</span>
        </button>
      ) : (
        <div className="flex">{head}</div>
      )}
      {open && <div className="mt-3 grid gap-3">{children}</div>}
    </section>
  );
}

/** A number box that keeps what is typed and reports a number (0 when empty). */
function NumInput({ id, value, onChange, decimal, className = "" }: { id?: string; value: number; onChange: (n: number) => void; decimal?: boolean; className?: string }) {
  const [text, setText] = useState(value ? String(value) : "");
  // Follow changes made elsewhere (switching the offer kind can raise the minimum).
  useEffect(() => setText((t) => ((Number(t) || 0) === value ? t : value ? String(value) : "")), [value]);
  return (
    <TextInput
      id={id}
      inputMode={decimal ? "decimal" : "numeric"}
      dir="ltr"
      className={`num ${className}`}
      value={text}
      onChange={(e) => {
        const raw = e.target.value.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
        const t = decimal ? raw.replace(/[^\d.]/g, "") : raw.replace(/\D/g, "");
        setText(t);
        onChange(Number(t) || 0);
      }}
    />
  );
}

/** Toggle chips for a short list (categories, client tags, tiers). */
function ChipPick({ items, value, onChange, empty }: { items: Named[]; value: string[]; onChange: (ids: string[]) => void; empty: string }) {
  const { pick } = useI18n();
  if (!items.length) return <p className="text-sm text-faint">{empty}</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((x) => {
        const on = value.includes(x.id);
        return (
          <button
            key={x.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== x.id) : [...value, x.id])}
            className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium ${on ? "border-brand bg-brand/10 text-brand" : "border-line text-ink hover:border-brand/50"}`}
          >
            {on && <G n="check" />}
            {pick(x)}
          </button>
        );
      })}
    </div>
  );
}

/** Products with a search box, grouped by category. `single` picks exactly one. */
function ProductPicker({ products, categories, value, onChange, single }: { products: CatalogProduct[]; categories: Category[]; value: string[]; onChange: (ids: string[]) => void; single?: boolean }) {
  const { tr, pick } = useI18n();
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? products.filter((p) => `${p.nameAr} ${p.nameEn} ${p.code}`.toLowerCase().includes(s)) : products;
  }, [products, q]);
  const groups = useMemo(
    () => [...categories.map((c) => ({ id: c.id, name: pick(c), rows: shown.filter((p) => p.categoryId === c.id) })), { id: "", name: tr("بلا قسم", "No category"), rows: shown.filter((p) => !categories.some((c) => c.id === p.categoryId)) }].filter((g) => g.rows.length),
    [categories, shown, pick, tr],
  );
  const toggle = (id: string) => {
    if (single) return onChange([id]);
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  };
  const chosen = value.map((id) => products.find((p) => p.id === id)).filter((p): p is CatalogProduct => !!p);
  return (
    <div className="rounded-lg border border-line">
      {chosen.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-b border-line p-2">
          {chosen.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-brand/10 py-1 pe-1 ps-3 text-sm font-medium text-brand">
              {pick(p)}
              {!single && (
                <button type="button" className="grid h-7 w-7 place-items-center rounded-full hover:bg-brand/20" aria-label={tr("شيل", "Remove")} onClick={() => toggle(p.id)}>
                  <G n="x" />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 border-b border-line p-2">
        <div className="relative min-w-0 flex-1">
          <G n="search" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-faint" />
          <input className="input ps-9" placeholder={tr("دوّر على صنف…", "Search products…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("دوّر على صنف", "Search products")} />
        </div>
        {!single && (
          <button
            type="button"
            className="btn btn-ghost min-h-10 shrink-0 px-2 text-sm"
            onClick={() => {
              const all = shown.every((p) => value.includes(p.id));
              onChange(all ? value.filter((v) => !shown.some((p) => p.id === v)) : [...new Set([...value, ...shown.map((p) => p.id)])]);
            }}
          >
            {shown.length && shown.every((p) => value.includes(p.id)) ? tr("شيل الكل", "Clear all") : tr("اختار الكل", "Select all")}
          </button>
        )}
      </div>
      <div className="max-h-60 overflow-y-auto overscroll-contain p-1">
        {!groups.length && <p className="p-3 text-center text-sm text-faint">{tr("ما في أصناف بهالاسم", "No products match")}</p>}
        {groups.map((g) => (
          <div key={g.id}>
            <div className="px-3 pb-1 pt-2 text-xs font-semibold text-brand">{g.name}</div>
            {g.rows.map((p) => {
              const on = value.includes(p.id);
              return (
                <label key={p.id} className={`flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 ${on ? "bg-brand/10" : "hover:bg-sunken"}`}>
                  <input type={single ? "radio" : "checkbox"} className="h-4 w-4 accent-ink" checked={on} onChange={() => toggle(p.id)} />
                  <span className={`min-w-0 flex-1 truncate ${on ? "font-semibold" : ""}`}>{pick(p)}</span>
                  <span className="num ltr shrink-0 text-xs text-faint">{money(p.price, p.currency)}</span>
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- the template choice ---------- */

export function TemplatePicker({ onPick, onClose }: { onPick: (k: TemplateKey) => void; onClose: () => void }) {
  const { tr } = useI18n();
  return (
    <Modal title={tr("شو نوع العرض؟", "What kind of offer?")} onClose={onClose} wide>
      <p className="-mt-2 mb-4 text-sm text-muted">{tr("اختار شكل قريب، وبعدين بتعدّل كل التفاصيل.", "Pick the closest one, then adjust every detail.")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {TEMPLATES.map((t) => (
          <button key={t.key} type="button" onClick={() => onPick(t.key)} className="card flex min-h-24 items-start gap-3 text-start transition hover:border-brand hover:bg-brand/5 active:scale-[.98]">
            <GlyphBadge n={t.icon} tone={t.key === "per_piece" ? "good" : t.key === "order_off" ? "warn" : "brand"} />
            <span className="min-w-0">
              <span className="block text-lg font-bold">{tr(t.ar, t.en)}</span>
              <span className="mt-0.5 block text-sm text-muted">{tr(t.hintAr, t.hintEn)}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

/* ---------- the editor ---------- */

type ScopeMode = "all" | "products" | "categories";

function startForm(rule: OfferRule | null, template: TemplateKey | null): OfferBody {
  if (rule) {
    const { id: _id, ...body } = rule;
    return { ...BLANK, ...body };
  }
  const t = TEMPLATES.find((x) => x.key === template);
  return { ...BLANK, ...(t?.body ?? {}) };
}

export function OfferEditor({ rule, template, onClose, onSaved }: { rule: OfferRule | null; template: TemplateKey | null; onClose: () => void; onSaved: () => void }) {
  const { tr, lang, err, fieldErrors } = useI18n();
  const toast = useToast();
  const data = useOfferNames();
  const [f, setF] = useState<OfferBody>(() => startForm(rule, template));
  const set = (patch: Partial<OfferBody>) => setF((cur) => ({ ...cur, ...patch }));
  const [scope, setScope] = useState<ScopeMode>(f.productIds.length ? "products" : f.categoryIds.length ? "categories" : "all");
  const [offMode, setOffMode] = useState<"pct" | "amount">(f.amountOff > 0 && !(f.pct > 0) ? "amount" : "pct");
  const [linked, setLinked] = useState(template === "bxgy" || (f.kind === "gift" && f.giftMode === "fixed" && f.productIds.length === 1 && f.giftProductIds[0] === f.productIds[0]));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const isLinked = linked && f.kind === "gift" && f.giftMode === "fixed" && f.trigger === "pieces";
  const fmt = (n: number) => money(n, f.currency, lang);

  /** What is actually sent: fields of other kinds cleared, the chosen scope only. */
  const body = useMemo<OfferBody>(() => {
    const b: OfferBody = {
      ...f,
      minQty: f.trigger === "pieces" ? f.minQty : 0,
      minAmount: f.trigger === "amount" ? f.minAmount : 0,
      amountPerPiece: f.kind === "per_piece" ? f.amountPerPiece : 0,
      pct: f.kind === "order_off" && offMode === "pct" ? f.pct : 0,
      amountOff: f.kind === "order_off" && offMode === "amount" ? f.amountOff : 0,
      giftQty: f.kind === "gift" ? f.giftQty : 0,
      giftProductIds: f.kind === "gift" ? (f.giftMode === "fixed" ? f.giftProductIds.slice(0, 1) : f.giftProductIds) : [],
      productIds: isLinked ? f.giftProductIds.slice(0, 1) : scope === "products" ? f.productIds : [],
      categoryIds: !isLinked && scope === "categories" ? f.categoryIds : [],
      audienceIds: f.audience === "tags" || f.audience === "tiers" ? f.audienceIds : [],
    };
    return b;
  }, [f, offMode, scope, isLinked]);

  const problems = useMemo(() => {
    const p: string[] = [];
    if (body.trigger === "pieces" && !(Number.isInteger(body.minQty) && body.minQty >= (body.kind === "per_piece" ? 2 : 1))) p.push("minQty");
    if (body.trigger === "amount" && !(body.minAmount > 0)) p.push("minAmount");
    if (body.kind === "per_piece" && !(body.amountPerPiece > 0)) p.push("amountPerPiece");
    if (body.kind === "order_off" && (offMode === "pct" ? !(body.pct > 0 && body.pct <= 100) : !(body.amountOff > 0))) p.push("pct");
    if (body.kind === "gift" && body.giftQty < 1) p.push("giftQty");
    if (body.kind === "gift" && (body.giftMode === "fixed" ? body.giftProductIds.length !== 1 : !body.giftProductIds.length)) p.push("giftProductIds");
    if (!isLinked && scope === "products" && !body.productIds.length) p.push("productIds");
    if (!isLinked && scope === "categories" && !body.categoryIds.length) p.push("categoryIds");
    if (body.startDate && body.endDate && body.endDate < body.startDate) p.push("endDate");
    if ((body.audience === "tags" || body.audience === "tiers") && !body.audienceIds.length) p.push("audienceIds");
    return p;
  }, [body, offMode, scope, isLinked]);
  const valid = problems.length === 0;

  const sentence = valid ? offerSentence(body, data.names, tr, lang) : [];
  const example = valid ? exampleWords(body, tr, fmt) : "";

  const save = async () => {
    setErrors({});
    setBusy(true);
    const nameAr = f.nameAr.trim() || autoName(body, data.names, "ar");
    const nameEn = f.nameEn.trim() || (f.nameAr.trim() ? f.nameAr.trim() : autoName(body, data.names, "en"));
    try {
      const payload = { ...body, nameAr, nameEn };
      if (rule) await put(`/clients/discount-rules/${rule.id}`, payload);
      else await post("/clients/discount-rules", payload);
      toast(tr("انحفظ العرض", "Offer saved"));
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.issues) setErrors(fieldErrors(e));
      else toast(err(e), "error");
      setBusy(false);
    }
  };

  const currencySelect = (
    <Select aria-label={tr("العملة", "Currency")} value={f.currency} onChange={(e) => set({ currency: e.target.value as Currency })} className="!w-28 shrink-0">
      <option value="SYP">{tr("ل.س", "SYP")}</option>
      {(showsUsd() || f.currency === "USD") && <option value="USD">$</option>}
    </Select>
  );

  const setKind = (kind: PromoKind) => {
    const patch: Partial<OfferBody> = { kind };
    if (kind === "per_piece" && f.trigger === "pieces" && f.minQty < 2) patch.minQty = 2;
    if (kind === "gift" && f.giftQty < 1) patch.giftQty = 1;
    set(patch);
  };
  const setGiftMode = (giftMode: GiftMode) => set({ giftMode, giftProductIds: giftMode === "fixed" ? f.giftProductIds.slice(0, 1) : f.giftProductIds });

  const timingSummary = [
    f.startDate || f.endDate ? `${f.startDate || "…"} → ${f.endDate || "…"}` : "",
    f.days.length && f.days.length < 7
      ? DAY_ORDER.filter((d) => f.days.includes(d))
          .map((d) => tr(DAY_NAME[d]?.ar ?? "", DAY_NAME[d]?.en ?? ""))
          .join(tr("، ", ", "))
      : "",
    f.fromTime || f.toTime ? `${f.fromTime || "…"}–${f.toTime || "…"}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const hasTiming = !!timingSummary;
  const audienceWords: Record<Audience, string> = {
    all: tr("كل الزبائن", "Everyone"),
    first_order: tr("أول طلب", "First order"),
    tags: tr("وسوم معيّنة", "Some tags"),
    tiers: tr("فئات معيّنة", "Some tiers"),
  };
  const limitSummary = [f.limitPer !== "none" ? tr(`${LIMIT_WORDS[f.limitPer].ar} لكل زبون`, `${LIMIT_WORDS[f.limitPer].en} per client`) : "", f.maxUses > 0 ? tr(`أول ${f.maxUses} طلب`, `first ${f.maxUses} orders`) : ""].filter(Boolean).join(" · ");

  return (
    <Modal
      wide
      title={rule ? tr("تعديل العرض", "Edit offer") : tr("عرض تلقائي جديد", "New automatic offer")}
      onClose={onClose}
      footer={
        <>
          <button className="btn min-h-10" onClick={onClose}>
            {tr("إلغاء", "Cancel")}
          </button>
          <button className="btn btn-primary min-h-10" onClick={() => void save()} disabled={!valid || busy}>
            {busy ? tr("عم نحفظ…", "Saving…") : tr("حفظ العرض", "Save offer")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        {data.catalogError ? <p className="rounded-lg bg-bad/10 p-3 text-sm text-bad">{tr("ما قدرنا نجيب المنيو. يمكن صلاحيتك ما بتشوف الأصناف.", "Could not load the menu. Your role may not see products.")}</p> : null}

        {/* the reward kind */}
        <Choice
          label={tr("نوع العرض", "Offer kind")}
          value={f.kind}
          onChange={setKind}
          options={[
            { key: "gift", label: tr("قطع هدية", "Free pieces"), icon: "gift" },
            { key: "per_piece", label: tr("حسم عالقطعة", "Off each piece"), icon: "tag" },
            { key: "order_off", label: tr("حسم عالفاتورة", "Off the order"), icon: "percent" },
          ]}
        />

        {/* condition */}
        <Section icon="target" title={tr("الشرط", "The condition")} hint={tr("شو لازم يوصل الطلب ليطلعلو العرض", "What the order must reach to get the offer")}>
          <Choice
            label={tr("نوع الشرط", "Condition type")}
            value={f.trigger}
            onChange={(trigger) => set({ trigger, minQty: trigger === "pieces" && f.minQty < 1 ? (f.kind === "per_piece" ? 2 : 1) : f.minQty })}
            options={[
              { key: "pieces", label: tr("عدد قطع", "Number of pieces"), icon: "box" },
              { key: "amount", label: tr("قيمة الطلب", "Order amount"), icon: "cash" },
            ]}
          />
          {f.trigger === "pieces" ? (
            <Field
              label={isLinked ? tr("كم قطعة لازم يشتري", "How many pieces to buy") : tr("الطلب فيه (قطعة أو أكتر)", "The order has (pieces or more)")}
              htmlFor="of-min"
              error={errors.minQty ?? (problems.includes("minQty") && f.minQty ? (f.kind === "per_piece" ? tr("أقل شي قطعتين", "At least 2 pieces") : tr("أقل شي قطعة", "At least 1 piece")) : undefined)}
            >
              <NumInput id="of-min" value={f.minQty} onChange={(minQty) => set({ minQty })} className="sm:max-w-48" />
            </Field>
          ) : (
            <Field label={tr("قيمة الطلب (أو أكتر)", "Order amount (or more)")} htmlFor="of-amt" error={errors.minAmount} hint={tr("بعد أي حسم تاني، وبدون القطع الهدية", "After other discounts, without the free pieces")}>
              <div className="flex gap-2 sm:max-w-sm">
                <NumInput id="of-amt" decimal value={f.minAmount} onChange={(minAmount) => set({ minAmount })} />
                {currencySelect}
              </div>
            </Field>
          )}
        </Section>

        {/* reward */}
        <Section icon={f.kind === "gift" ? "gift" : f.kind === "per_piece" ? "tag" : "percent"} title={tr("المكافأة", "The reward")} hint={tr("شو بياخد الزبون", "What the client gets")}>
          {f.kind === "per_piece" && (
            <Field label={tr("الحسم على كل قطعة", "Off every piece")} htmlFor="of-per" error={errors.amountPerPiece}>
              <div className="flex gap-2 sm:max-w-sm">
                <NumInput id="of-per" decimal value={f.amountPerPiece} onChange={(amountPerPiece) => set({ amountPerPiece })} />
                {currencySelect}
              </div>
            </Field>
          )}
          {f.kind === "order_off" && (
            <>
              <Choice
                label={tr("نوع الحسم", "Discount type")}
                value={offMode}
                onChange={setOffMode}
                options={[
                  { key: "pct", label: tr("نسبة ٪", "Percentage"), icon: "percent" },
                  { key: "amount", label: tr("مبلغ ثابت", "Fixed amount"), icon: "cash" },
                ]}
              />
              {offMode === "pct" ? (
                <Field label={tr("النسبة", "Percentage")} htmlFor="of-pct" error={errors.pct ?? (f.pct > 100 ? tr("لازم تكون بين 1 و 100", "Between 1 and 100") : undefined)}>
                  <div className="flex items-center gap-2 sm:max-w-48">
                    <NumInput id="of-pct" decimal value={f.pct} onChange={(pct) => set({ pct })} />
                    <span className="font-bold text-muted">٪</span>
                  </div>
                </Field>
              ) : (
                <Field label={tr("المبلغ اللي بينحسم", "Amount off")} htmlFor="of-off" error={errors.pct ?? errors.amountOff}>
                  <div className="flex gap-2 sm:max-w-sm">
                    <NumInput id="of-off" decimal value={f.amountOff} onChange={(amountOff) => set({ amountOff })} />
                    {currencySelect}
                  </div>
                </Field>
              )}
            </>
          )}
          {f.kind === "gift" && (
            <>
              <Field label={tr("كم قطعة هدية", "How many free pieces")} htmlFor="of-gq" error={errors.giftQty}>
                <NumInput id="of-gq" value={f.giftQty} onChange={(giftQty) => set({ giftQty })} className="sm:max-w-48" />
              </Field>
              <div>
                <span className="label">{tr("مين بينقّي القطع", "Who picks the pieces")}</span>
                <Choice
                  label={tr("مين بينقّي القطع", "Who picks the pieces")}
                  value={f.giftMode}
                  onChange={setGiftMode}
                  options={[
                    { key: "client", label: tr("الزبون بيختار", "The client picks"), icon: "user" },
                    { key: "staff", label: tr("المحل بينقّي", "The shop picks"), icon: "store" },
                    { key: "fixed", label: tr("صنف محدد", "One set product"), icon: "pin" },
                  ]}
                />
                <p className="mt-1 text-xs text-faint">
                  {f.giftMode === "client"
                    ? tr("الزبون بيختار القطع من الأصناف اللي بتحددها، بالبورتال أو عالكاشير.", "The client chooses from the products you set, on the portal or at the till.")
                    : f.giftMode === "staff"
                      ? tr("الطلب بيوصل للمحل وانتو بتنقّوا القطع من هالأصناف.", "The order reaches the shop and you pick the pieces from these products.")
                      : tr("دايماً نفس الصنف بينضاف لحالو عالطلب.", "The same product is always added by itself.")}
                </p>
              </div>
              {f.giftMode === "fixed" && f.trigger === "pieces" && (
                <Toggle on={linked} onChange={setLinked} title={tr("الهدية من نفس الصنف اللي انشرى", "The gift is the product bought")} hint={tr("مثل «اشتري 5 فلافل وخد وحدة»: بس هالصنف بينحسب بالشرط.", "Like “buy 5 falafel, get 1”: only this product counts.")} />
              )}
              <Field
                label={f.giftMode === "fixed" ? (isLinked ? tr("الصنف", "The product") : tr("صنف الهدية", "The gift product")) : tr("القطع الهدية من هالأصناف", "Free pieces from these products")}
                error={errors.giftProductIds ?? (problems.includes("giftProductIds") && f.giftProductIds.length > 1 && f.giftMode === "fixed" ? tr("صنف واحد بس", "One product only") : undefined)}
              >
                {data.catalogLoading ? (
                  <p className="text-sm text-faint">{tr("عم نجيب المنيو…", "Loading the menu…")}</p>
                ) : (
                  <ProductPicker products={data.products} categories={data.categories} value={f.giftProductIds} single={f.giftMode === "fixed"} onChange={(giftProductIds) => set({ giftProductIds })} />
                )}
              </Field>
            </>
          )}
        </Section>

        {/* repeat */}
        <section className="rounded-xl border border-line p-3 sm:p-4">
          <Toggle
            on={f.repeat}
            onChange={(repeat) => set({ repeat })}
            title={tr("لكل", "For every")}
            hint={
              f.kind === "order_off" && offMode === "pct"
                ? tr("ما بيفرق مع النسبة: النسبة على كل الطلب.", "No effect on a percentage: it is off the whole order.")
                : f.kind === "per_piece"
                  ? tr("ما بيفرق هون: الحسم أصلاً على كل قطعة.", "No effect here: it is already off every piece.")
                  : tr(
                      `المكافأة بتتكرر كل ما الطلب وصل الشرط مرة كمان (مثلاً كل ${f.trigger === "amount" ? fmt(f.minAmount || 100000) : `${f.minQty || 100} قطعة`}).`,
                      `The reward repeats each time the order reaches the condition again (e.g. every ${f.trigger === "amount" ? fmt(f.minAmount || 100000) : `${f.minQty || 100} pieces`}).`,
                    )
            }
          />
        </section>

        {/* which products count */}
        {!isLinked && (
          <Section icon="list" title={tr("على أي أصناف", "Which products")} hint={tr("الأصناف اللي بتنحسب بالشرط وبينزل عليها الحسم", "The products that count toward the condition and get the discount")}>
            <Choice
              label={tr("على أي أصناف", "Which products")}
              value={scope}
              onChange={setScope}
              options={[
                { key: "all", label: tr("كل المنيو", "Whole menu") },
                { key: "products", label: tr("أصناف معيّنة", "Some products") },
                { key: "categories", label: tr("أقسام معيّنة", "Some categories") },
              ]}
            />
            {scope === "products" && (
              <Field label={tr("الأصناف", "Products")} error={errors.productIds}>
                <ProductPicker products={data.products} categories={data.categories} value={f.productIds} onChange={(productIds) => set({ productIds })} />
              </Field>
            )}
            {scope === "categories" && (
              <Field label={tr("الأقسام", "Categories")} error={errors.categoryIds}>
                <ChipPick items={data.categories} value={f.categoryIds} onChange={(categoryIds) => set({ categoryIds })} empty={tr("ما في أقسام", "No categories")} />
              </Field>
            )}
          </Section>
        )}

        {/* timing */}
        <Section optional startOpen={hasTiming} icon="clock" title={tr("التوقيت", "Timing")} hint={tr("فاضي = كل يوم وكل الوقت", "Empty = every day, all day")} summary={timingSummary}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={tr("من تاريخ", "From date")} htmlFor="of-sd" error={errors.startDate}>
              <TextInput id="of-sd" type="date" value={f.startDate} onChange={(e) => set({ startDate: e.target.value })} />
            </Field>
            <Field label={tr("لتاريخ", "To date")} htmlFor="of-ed" error={errors.endDate ?? (problems.includes("endDate") ? tr("النهاية قبل البداية", "The end is before the start") : undefined)}>
              <TextInput id="of-ed" type="date" value={f.endDate} min={f.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} />
            </Field>
          </div>
          <div>
            <span className="label">{tr("أيام الأسبوع (ولا يوم = كل الأيام)", "Week days (none = every day)")}</span>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-7">
              {DAY_ORDER.map((d) => {
                const on = f.days.includes(d);
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set({ days: on ? f.days.filter((x) => x !== d) : [...f.days, d] })}
                    className={`min-h-10 rounded-lg border px-1 text-sm font-semibold ${on ? "border-brand bg-brand/10 text-brand" : "border-line text-ink hover:border-brand/50"}`}
                  >
                    {tr(DAY_NAME[d]?.ar ?? "", DAY_NAME[d]?.en ?? "")}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
            <Field label={tr("من الساعة", "From")} htmlFor="of-ft" error={errors.fromTime}>
              <input id="of-ft" type="time" dir="ltr" className="input num" value={f.fromTime} onChange={(e) => set({ fromTime: e.target.value })} />
            </Field>
            <Field label={tr("للساعة", "To")} htmlFor="of-tt" error={errors.toTime}>
              <input id="of-tt" type="time" dir="ltr" className="input num" value={f.toTime} onChange={(e) => set({ toTime: e.target.value })} />
            </Field>
          </div>
          {f.fromTime && f.toTime && f.toTime < f.fromTime && <p className="text-xs text-muted">{tr("الساعة التانية أبكر: العرض بيكمّل لبعد نص الليل.", "The end is earlier: the offer runs past midnight.")}</p>}
          {hasTiming && (
            <button type="button" className="btn btn-ghost min-h-10 justify-self-start text-sm" onClick={() => set({ startDate: "", endDate: "", days: [], fromTime: "", toTime: "" })}>
              <G n="x" /> {tr("بلا توقيت", "Clear timing")}
            </button>
          )}
        </Section>

        {/* audience */}
        <Section optional startOpen={f.audience !== "all"} icon="user" title={tr("لمين", "Who gets it")} summary={audienceWords[f.audience]}>
          <Choice<Audience>
            label={tr("لمين", "Who gets it")}
            value={f.audience}
            onChange={(audience) => set({ audience, audienceIds: audience === f.audience ? f.audienceIds : [] })}
            options={(Object.keys(audienceWords) as Audience[]).map((k) => ({ key: k, label: audienceWords[k] }))}
          />
          {f.audience === "first_order" && <p className="text-xs text-muted">{tr("للزبون اللي ما إلو ولا طلب قبل.", "For a client with no earlier order.")}</p>}
          {f.audience === "tags" && (
            <Field label={tr("الزبائن اللي عليهم هالوسوم", "Clients with these tags")} error={errors.audienceIds}>
              <ChipPick items={data.tags} value={f.audienceIds} onChange={(audienceIds) => set({ audienceIds })} empty={tr("ما في وسوم للزبائن لسا. ضيفها من صفحة الزبائن.", "No client tags yet. Add them on the clients page.")} />
            </Field>
          )}
          {f.audience === "tiers" && (
            <Field label={tr("الزبائن من هالفئات", "Clients in these tiers")} error={errors.audienceIds}>
              <ChipPick items={data.tiers} value={f.audienceIds} onChange={(audienceIds) => set({ audienceIds })} empty={tr("ما في فئات لسا.", "No tiers yet.")} />
            </Field>
          )}
        </Section>

        {/* limits */}
        <Section optional startOpen={!!limitSummary} icon="lock" title={tr("الحدود", "Limits")} summary={limitSummary || tr("بلا حدود", "No limit")}>
          <div>
            <span className="label">{tr("كل زبون بياخدو", "Each client gets it")}</span>
            <Choice<LimitPer> label={tr("لكل زبون", "Per client")} value={f.limitPer} onChange={(limitPer) => set({ limitPer })} options={(Object.keys(LIMIT_WORDS) as LimitPer[]).map((k) => ({ key: k, label: tr(LIMIT_WORDS[k].ar, LIMIT_WORDS[k].en) }))} />
          </div>
          <Field label={tr("كم مرة بالمجموع (0 = بلا حد)", "Total uses (0 = no limit)")} htmlFor="of-max" error={errors.maxUses} hint={tr("مثلاً أول 50 طلب بس", "e.g. the first 50 orders only")}>
            <NumInput id="of-max" value={f.maxUses} onChange={(maxUses) => set({ maxUses })} className="sm:max-w-48" />
          </Field>
        </Section>

        {/* combine + where */}
        <section className="grid gap-3 rounded-xl border border-line p-3 sm:p-4">
          <Toggle
            on={f.stacks}
            onChange={(stacks) => set({ stacks })}
            title={tr("بيجتمع مع العروض التانية", "Combines with other offers")}
            hint={f.stacks ? tr("بينضاف مع أي عرض تاني وصلو الطلب.", "Given together with any other offer the order reaches.") : tr("بيطلع لحالو، بس إذا كان أحسن للزبون من باقي العروض مع بعض.", "Given alone, only when worth more than the others together.")}
          />
          <div>
            <span className="label">{tr("وين بيشتغل", "Where it applies")}</span>
            <Choice<AppliesTo> label={tr("وين بيشتغل", "Where it applies")} value={f.appliesTo} onChange={(appliesTo) => set({ appliesTo })} options={(Object.keys(WHERE) as AppliesTo[]).map((k) => ({ key: k, label: tr(WHERE[k].ar, WHERE[k].en), icon: k === "portal" ? "mobile" : k === "staff" ? "store" : "globe" }))} />
          </div>
        </section>

        {/* name */}
        <section className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-2 sm:p-4">
          <Field label={tr("اسم العرض (بيشوفو الزبون)", "Offer name (the client sees it)")} htmlFor="of-ar" error={errors.nameAr} hint={tr("إذا تركتو فاضي منسمّيه لحالنا", "Leave empty and we name it")}>
            <TextInput id="of-ar" dir="rtl" maxLength={60} value={f.nameAr} placeholder={valid ? autoName(body, data.names, "ar") : tr("مثلاً: عرض الجمعة", "e.g. Friday deal")} onChange={(e) => set({ nameAr: e.target.value })} />
          </Field>
          <Field label={tr("الاسم بالإنكليزي (اختياري)", "English name (optional)")} htmlFor="of-en" error={errors.nameEn}>
            <TextInput id="of-en" dir="ltr" maxLength={60} value={f.nameEn} onChange={(e) => set({ nameEn: e.target.value })} />
          </Field>
          <div className="sm:col-span-2">
            <Toggle on={f.active} onChange={(active) => set({ active })} title={tr("شغّال", "Active")} hint={f.active ? tr("العرض بيشتغل أول ما تحفظ (حسب التوقيت).", "Runs as soon as you save (within its timing).") : tr("محفوظ بس موقوف.", "Saved but paused.")} />
          </div>
        </section>

        {/* live summary */}
        {valid ? (
          <div className="rounded-xl bg-good/10 p-3 text-sm text-good" aria-live="polite">
            <p className="mb-1 flex items-center gap-1.5 font-bold">
              <G n="sparkle" /> {tr("هيك رح يشتغل:", "This is how it works:")}
            </p>
            <p className="font-semibold leading-relaxed text-ink">{sentence.join(" · ")}</p>
            {example && <p className="mt-1.5 text-good">{example}</p>}
          </div>
        ) : (
          <div className="rounded-xl bg-sunken p-3 text-sm text-muted" aria-live="polite">
            <G n="alert" className="me-1.5" />
            {missingWords(problems, tr)}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** "Example: an order of 250 pieces gets 40 free pieces." */
function exampleWords(b: OfferBody, tr: (a: string, e: string) => string, fmt: (n: number) => string) {
  if (b.trigger === "pieces" && b.kind === "per_piece") return tr(`مثال: طلب فيه ${b.minQty} قطعة بياخد ${fmt(b.amountPerPiece * b.minQty)} حسم.`, `Example: an order of ${b.minQty} pieces gets ${fmt(b.amountPerPiece * b.minQty)} off.`);
  if (b.kind === "gift" && b.repeat) {
    const pieces = b.trigger === "pieces";
    const have = pieces ? b.minQty * 2 + Math.floor(b.minQty / 2) : b.minAmount * 2.5;
    return tr(
      `مثال: طلب ${pieces ? `فيه ${have} قطعة` : `بـ ${fmt(have)}`} بياخد ${b.giftQty * 2} قطعة هدية.`,
      `Example: an order of ${pieces ? `${have} pieces` : fmt(have)} gets ${b.giftQty * 2} free pieces.`,
    );
  }
  if (b.kind === "order_off" && b.pct > 0 && b.trigger === "amount") return tr(`مثال: طلب بـ ${fmt(b.minAmount)} بياخد ${fmt((b.minAmount * b.pct) / 100)} حسم.`, `Example: an order of ${fmt(b.minAmount)} gets ${fmt((b.minAmount * b.pct) / 100)} off.`);
  if (b.kind === "order_off" && b.amountOff > 0 && b.repeat) return tr(`مثال: إذا الطلب وصل الشرط مرتين بياخد ${fmt(b.amountOff * 2)} حسم.`, `Example: reaching the condition twice gets ${fmt(b.amountOff * 2)} off.`);
  return "";
}

function missingWords(problems: string[], tr: (a: string, e: string) => string) {
  const words: Record<string, string> = {
    minQty: tr("عدد القطع بالشرط", "the number of pieces"),
    minAmount: tr("قيمة الطلب", "the order amount"),
    amountPerPiece: tr("الحسم عالقطعة", "the discount per piece"),
    pct: tr("قيمة الحسم", "the discount"),
    giftQty: tr("عدد القطع الهدية", "how many free pieces"),
    giftProductIds: tr("أصناف الهدية", "the gift products"),
    productIds: tr("الأصناف", "the products"),
    categoryIds: tr("الأقسام", "the categories"),
    endDate: tr("التواريخ", "the dates"),
    audienceIds: tr("لمين العرض", "who gets it"),
  };
  return tr(`ناقص: ${problems.map((p) => words[p] ?? p).join("، ")}`, `Still needed: ${problems.map((p) => words[p] ?? p).join(", ")}`);
}
