import { useState, type ReactNode } from "react";
import { post } from "../lib/api";
import { currencyChoices, money, MOVE_LABEL, num, showsUsd, startCurrency, usd, type Currency } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { useToast } from "../lib/toast";
import type { CashBox, PaymentMethod } from "../lib/types";
import { useData } from "../lib/useData";
import { Field, Modal, Spinner, TextInput } from "./ui";
import { G, type GlyphName } from "./Glyph";

interface MyMoney {
  rate: number | null;
  boxes: { id: string; kind: string; nameAr: string; nameEn: string; currency: Currency; balance: number; usd: number }[];
  cashUsd: number;
  clientsOweUsd: number;
  goodsAtShopsUsd: number;
  weOweUsd: number;
  dueExpensesUsd: number;
  totalUsd: number;
}

type Section = "boxes" | "clients" | "goods" | "suppliers" | "expenses";

interface Detail {
  id: string;
  who: string | null;
  kind: string;
  number: number | null;
  note: string;
  at: string | null;
  amount: number;
  currency: Currency;
  nameAr?: string | null;
  nameEn?: string | null;
  by?: string | null;
  refId?: string | null;
}

/** One action from inside the cloud: the client paid, we paid a supplier, or a due expense got paid. */
type Action = { kind: "client" | "supplier" | "expense"; refId: string; who: string; amountUsd: number };

function ActionDialog({ action, rate, onClose, onDone }: { action: Action; rate: number | null; onClose: () => void; onDone: () => void }) {
  const { tr, pick, lang, err } = useI18n();
  const toast = useToast();
  const methods = useData<{ rows: PaymentMethod[] }>(action.kind === "client" ? "/money/methods" : null);
  const boxes = useData<{ rows: (CashBox & { balance: number | null })[] }>(action.kind === "client" ? null : "/money/boxes");
  // SYP needs a rate; without one the amount stays in dollars
  const [currency, setCurrency] = useState<Currency>(rate ? startCurrency("USD") : "USD");
  const [amount, setAmount] = useState(action.kind === "expense" ? "" : String(currency === "SYP" && rate ? Math.round(action.amountUsd * rate) : Math.round(action.amountUsd * 100) / 100));
  const curChoices = currencyChoices(currency);
  // while the dollar is hidden usd() already prints SYP, so the "(… SYP)" part would repeat it
  const owedSyp = rate && showsUsd() ? ` (${money(action.amountUsd * rate, "SYP", lang)})` : "";
  const [pickId, setPickId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const choices =
    action.kind === "client"
      ? (methods.data?.rows ?? []).filter((m) => m.kind === "box" && m.active).map((m) => ({ id: m.id, label: pick(m), icon: (m.systemKey === "cash" ? "cash" : m.systemKey === "sham" ? "mobile" : "card") as GlyphName }))
      : (boxes.data?.rows ?? []).filter((b) => b.active && b.kind !== "rep").map((b) => ({ id: b.id, label: `${pick(b)}${b.balance !== null ? ` · ${money(b.balance, b.currency, lang)}` : ""}`, icon: (b.kind === "wallet" ? "mobile" : "cash") as GlyphName }));
  const chosen = pickId || choices[0]?.id || "";
  const n = num(amount);
  const ready = !!chosen && (action.kind === "expense" || n > 0);
  const switchCurrency = (c: Currency) => {
    if (c === currency) return;
    // keep the same value when switching: $10 ↔ 150,000 SYP at today's rate
    if (rate && n > 0) setAmount(String(c === "SYP" ? Math.round(n * rate) : Math.round((n / rate) * 100) / 100));
    setCurrency(c);
  };
  const save = async () => {
    setBusy(true);
    try {
      if (action.kind === "client") await post(`/clients/${action.refId}/payments`, { amount: n, currency, methodId: chosen, note });
      else if (action.kind === "supplier") await post(`/purchases/suppliers/${action.refId}/pay`, { amount: n, currency, boxId: chosen, note });
      else await post(`/expenses/${action.refId}/pay`, { boxId: chosen });
      toast(tr("انسجّل", "Recorded"));
      onDone();
    } catch (e) {
      toast(err(e), "error");
      setBusy(false);
    }
  };
  const title = action.kind === "client" ? tr(`${action.who} دفع`, `${action.who} paid`) : action.kind === "supplier" ? tr(`ادفع لـ ${action.who}`, `Pay ${action.who}`) : tr(`ادفع المصروف: ${action.who}`, `Pay the expense: ${action.who}`);
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {tr("رجوع", "Back")}
          </button>
          <button className="btn btn-primary" disabled={!ready || busy} onClick={() => void save()}>
            {busy ? "…" : tr("سجّل", "Record")}
          </button>
        </>
      }
    >
      <div className="grid gap-3">
        <div>
          <div className="label">{action.kind === "client" ? tr("كيف دفع؟", "How did they pay?") : tr("من أي صندوق؟", "From which box?")}</div>
          <div className="grid grid-cols-2 gap-2">
            {choices.map((c) => (
              <button key={c.id} type="button" onClick={() => setPickId(c.id)} aria-pressed={chosen === c.id} className={`rounded-xl border-2 p-2.5 text-start text-sm font-bold ${chosen === c.id ? "border-brand bg-brand/5" : "border-line hover:border-muted"}`}>
                <G n={c.icon} className="me-1 text-brand" />
                {c.label}
              </button>
            ))}
          </div>
        </div>
        {action.kind !== "expense" && (
          <div className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label={tr("المبلغ", "Amount")} htmlFor="mc-amt" hint={tr(`المطلوب ${usd(action.amountUsd)}${owedSyp}`, `Owed ${usd(action.amountUsd)}${owedSyp}`)}>
              <TextInput id="mc-amt" inputMode="decimal" dir="ltr" className="num" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
            </Field>
            {curChoices.length > 1 ? (
              <div className="mb-[2px] inline-flex rounded-lg bg-sunken p-0.5">
                {curChoices.map((c) => (
                  <button key={c} type="button" disabled={c === "SYP" && !rate} onClick={() => switchCurrency(c)} className={`rounded-md px-3 py-2 text-sm font-bold disabled:opacity-40 ${currency === c ? "bg-surface text-brand shadow-sm" : "text-muted"}`}>
                    {c === "USD" ? "$" : lang === "ar" ? "ل.س" : "SYP"}
                  </button>
                ))}
              </div>
            ) : (
              <span className="mb-2.5 text-sm font-bold text-muted">{lang === "ar" ? "ل.س" : "SYP"}</span>
            )}
          </div>
        )}
        {action.kind === "expense" && (
          <p className="rounded-xl bg-sunken p-3 text-sm">
            {tr("المبلغ", "Amount")}: <b className="num ltr">{usd(action.amountUsd)}</b>
          </p>
        )}
        {action.kind !== "expense" && (
          <Field label={tr("ملاحظة (اختياري)", "Note (optional)")} htmlFor="mc-note">
            <TextInput id="mc-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} />
          </Field>
        )}
      </div>
    </Modal>
  );
}

const KIND_LABEL: Record<string, { ar: string; en: string }> = {
  ...MOVE_LABEL,
  order_cancel: { ar: "إلغاء طلب", en: "Cancelled order" },
  charge: { ar: "فاتورة", en: "Invoice" },
  subscription: { ar: "اشتراك", en: "Subscription" },
  adjust: { ar: "تعديل", en: "Adjustment" },
  return: { ar: "مرتجع", en: "Return" },
  consignment: { ar: "أمانة", en: "Consignment" },
};

const CLOUD = "M7 18h10.5a4.5 4.5 0 0 0 .6-8.96A6 6 0 0 0 6.4 10.1 4 4 0 0 0 7 18z";

export function CloudIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={CLOUD} />
      <path d="M12 11v4M10.5 12.5 12 11l1.5 1.5" />
    </svg>
  );
}

/** Admin-only cloud in the top bar: all the money that is the owner's. */
export function MoneyCloud() {
  const { tr } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button data-tour="money-cloud" className="btn btn-ghost cloud-btn px-2 py-1.5 text-brand sm:px-2.5" onClick={() => setOpen(true)} aria-label={tr("كل مالي", "All my money")} title={tr("كل مالي", "All my money")}>
        <CloudIcon className="h-6 w-6" />
      </button>
      {open && <MoneyCloudDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function Line({ sign, label, value, tone, open, onToggle }: { sign: "+" | "−"; label: ReactNode; value: number; tone?: "bad"; open: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className="flex w-full items-baseline justify-between gap-3 border-b border-line py-2 text-start hover:text-brand">
      <span className="min-w-0">
        <span className={`me-2 inline-block w-3 font-bold ${sign === "+" ? "text-good" : "text-bad"}`}>{sign}</span>
        {label}
      </span>
      <span className="flex items-center gap-2">
        <span className={`num ltr whitespace-nowrap ${tone === "bad" ? "text-bad" : ""}`}>{usd(value)}</span>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={`h-4 w-4 self-center text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </span>
    </button>
  );
}

/** One big side of the cloud: what comes in from clients, or what goes out to suppliers. */
function Side({ tone, icon, title, hint, total, rate, children }: { tone: "good" | "bad"; icon: ReactNode; title: string; hint: string; total: number; rate: number | null; children: ReactNode }) {
  const { lang } = useI18n();
  return (
    <section className={`rounded-2xl border p-4 ${tone === "good" ? "border-good/40 bg-good/5" : "border-bad/40 bg-bad/5"}`}>
      <div className="mb-2 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className={`flex items-center gap-1.5 font-bold ${tone === "good" ? "text-good" : "text-bad"}`}>
            <span aria-hidden>{icon}</span>
            {title}
          </h3>
          <p className="text-xs text-muted">{hint}</p>
        </div>
        <div className="shrink-0 text-end">
          <div className={`num ltr text-2xl font-bold ${tone === "good" ? "text-good" : "text-bad"}`}>{usd(total)}</div>
          {rate && showsUsd() ? <div className="num ltr text-xs text-muted">{money(total * rate, "SYP", lang)}</div> : null}
        </div>
      </div>
      {children}
    </section>
  );
}

function Details({ section, onAction }: { section: Section; onAction: (a: Action) => void }) {
  const { tr, pick, lang, err, fmtDate } = useI18n();
  const { data, error } = useData<{ rows: Detail[]; total: number }>(`/reports/my-money/details/${section}`);
  if (error) return <p className="py-2 text-sm text-bad">{err(error)}</p>;
  if (!data) return <Spinner />;
  if (!data.rows.length) return <p className="border-b border-line py-3 text-center text-sm text-muted">{tr("ما في شي هون", "Nothing here")}</p>;
  const signed = section === "boxes";
  return (
    <div className="border-b border-line">
      <ul className="max-h-72 overflow-y-auto ps-5">
        {data.rows.map((d) => {
          const kind = tr(KIND_LABEL[d.kind]?.ar ?? d.kind, KIND_LABEL[d.kind]?.en ?? d.kind);
          const place = d.nameAr && d.nameEn ? tr(d.nameAr, d.nameEn) : null;
          // Expenses without a named person go by their category; a sale without a client is a walk-in.
          const title = d.who ?? (section === "expenses" ? (place ?? kind) : tr("زبون عابر", "Walk-in"));
          return (
            <li key={d.id} className="border-b border-line py-2 last:border-b-0">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 break-words font-medium">{title}</span>
                <span className={`num ltr whitespace-nowrap text-sm ${signed ? (d.amount < 0 ? "text-bad" : "text-good") : ""}`}>
                  {signed && d.amount > 0 ? "+" : ""}
                  {money(d.amount, d.currency, lang)}
                </span>
              </div>
              <div className="break-words text-xs text-muted">{[kind, d.number ? `#${d.number}` : "", place !== title ? place : "", d.note].filter(Boolean).join(" · ")}</div>
              <div className="text-xs text-faint num">{[d.at ? fmtDate(d.at, true) : "", d.by && d.by !== title ? tr(`سجّلها ${d.by}`, `by ${d.by}`) : ""].filter(Boolean).join(" · ")}</div>
              {d.refId && (section === "clients" || section === "suppliers" || section === "expenses") && (
                <button
                  type="button"
                  className="btn mt-1 px-2.5 py-1 text-xs"
                  onClick={() => onAction({ kind: section === "clients" ? "client" : section === "suppliers" ? "supplier" : "expense", refId: d.refId!, who: title, amountUsd: d.amount })}
                >
                  {section === "clients" ? (
                    <>
                      <G n="cash" /> {tr("سجّل دفعة", "Record a payment")}
                    </>
                  ) : section === "suppliers" ? (
                    <>
                      <G n="cash" /> {tr("ادفع للمورّد", "Pay supplier")}
                    </>
                  ) : (
                    <>
                      <G n="check" /> {tr("ادفعو", "Pay it")}
                    </>
                  )}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {data.total > data.rows.length && <p className="py-2 text-center text-xs text-muted num">{tr(`آخر ${data.rows.length} حركة من أصل ${data.total}`, `Latest ${data.rows.length} of ${data.total} moves`)}</p>}
    </div>
  );
}

function MoneyCloudDialog({ onClose }: { onClose: () => void }) {
  const { tr, pick, lang, err } = useI18n();
  const { data, error, reload } = useData<MyMoney>("/reports/my-money");
  const [opened, setOpened] = useState<Section | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [version, setVersion] = useState(0);
  const line = (section: Section) => ({ open: opened === section, onToggle: () => setOpened(opened === section ? null : section) });
  return (
    <Modal
      title={tr("كل مالي", "All my money")}
      onClose={onClose}
      footer={
        <button className="btn" onClick={onClose}>
          {tr("إغلاق", "Close")}
        </button>
      }
    >
      {error ? (
        <p className="text-bad">{err(error)}</p>
      ) : !data ? (
        <Spinner />
      ) : (
        <div>
          <div className="mb-4 rounded-2xl bg-gradient-to-br from-brand/15 to-brand/5 p-5 text-center">
            <CloudIcon className="cloud-float mx-auto mb-1 h-10 w-10 text-brand" />
            <div className="text-sm text-muted">{tr("هاد كلو إلك", "All of this is yours")}</div>
            <div className={`mt-1 text-4xl font-bold num ltr ${data.totalUsd < 0 ? "text-bad" : ""}`}>{usd(data.totalUsd)}</div>
            {data.rate && showsUsd() ? <div className="mt-1 text-sm text-muted num">{money(data.totalUsd * data.rate, "SYP", lang)}</div> : null}
          </div>

          <div className="mb-4 grid gap-3">
            <Side tone="good" icon={<G n="arrow-up" className="rotate-180" />} title={tr("رح آخد من الزبائن", "To get from clients")} hint={tr("ديون الزبائن والبضاعة اللي عندهم", "What clients owe and goods they hold")} total={data.clientsOweUsd + data.goodsAtShopsUsd} rate={data.rate}>
              <Line sign="+" label={tr("ديون على الزبائن", "Clients owe you")} value={data.clientsOweUsd} {...line("clients")} />
              {opened === "clients" && <Details key={`c${version}`} section="clients" onAction={setAction} />}
              <Line sign="+" label={tr("بضاعة بالمحلات (أمانة)", "Goods at shops (consignment)")} value={data.goodsAtShopsUsd} {...line("goods")} />
              {opened === "goods" && <Details key={`g${version}`} section="goods" onAction={setAction} />}
            </Side>
            <Side tone="bad" icon={<G n="arrow-up" />} title={tr("رح أعطي للموردين", "To give to suppliers")} hint={tr("اللي لازم ندفعو للموردين", "What we still have to pay suppliers")} total={data.weOweUsd} rate={data.rate}>
              <Line sign="−" label={tr("علينا للموردين", "We owe suppliers")} value={data.weOweUsd} tone={data.weOweUsd > 0 ? "bad" : undefined} {...line("suppliers")} />
              {opened === "suppliers" && <Details key={`s${version}`} section="suppliers" onAction={setAction} />}
            </Side>
          </div>

          <Line sign="+" label={tr("بالصناديق", "In the boxes")} value={data.cashUsd} {...line("boxes")} />
          {data.boxes.map((b) => (
            <div key={b.id} className="flex justify-between gap-3 ps-5 text-sm text-muted">
              <span>{pick(b)}</span>
              <span className="num ltr">{money(b.balance, b.currency, lang)}</span>
            </div>
          ))}
          {opened === "boxes" && <Details key={`b${version}`} section="boxes" onAction={setAction} />}
          <Line sign="−" label={tr("مصاريف لسا ما اندفعت", "Expenses not paid yet")} value={data.dueExpensesUsd} tone={data.dueExpensesUsd > 0 ? "bad" : undefined} {...line("expenses")} />
          {opened === "expenses" && <Details key={`e${version}`} section="expenses" onAction={setAction} />}
          <p className="mt-3 text-xs text-muted">{tr("افتح أي سطر وسجّل منو: دفعة زبون (كاش أو شام كاش)، دفعة لمورّد، أو مصروف مستحق.", "Open a line to act on it: a client payment (cash or Sham Cash), paying a supplier, or a due expense.")}</p>
        </div>
      )}
      {action && (
        <ActionDialog
          action={action}
          rate={data?.rate ?? null}
          onClose={() => setAction(null)}
          onDone={() => {
            setAction(null);
            setVersion((v) => v + 1);
            void reload();
          }}
        />
      )}
    </Modal>
  );
}
