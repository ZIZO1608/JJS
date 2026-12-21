import JsBarcode from "jsbarcode";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useParams, useSearchParams } from "react-router-dom";
import { INVOICE_TEMPLATE_DEFAULTS, readInvoiceTemplate, type InvoiceTemplate } from "@shared/invoiceTemplate";
import { put } from "../../lib/api";
import { useToast } from "../../lib/toast";
import { G } from "../../components/Glyph";
import { InvoiceA4View, InvoiceEditBar, docTotals, type InvoiceDoc } from "./InvoiceA4";
import { useAppSettings, type AppSettings } from "../../lib/appSettings";
import { money, qty as fq, showsUsd, today, usd, type Currency } from "../../lib/format";
import { useI18n, type Lang } from "../../lib/i18n";
import { desktop, getRoll, readDevicePrinters, receiptLinkUrl, setRoll, type PrintKind, type ReceiptHandoff, type RollState } from "../../lib/print";
import { useData } from "../../lib/useData";
import type { PeriodReport } from "../../lib/types";
import { waLink } from "../distribution/common";
import { discountWords, lineRuleWords, type AppliedTax, type LineOption, type OrderRow } from "../orders/shared";
import { isGiftLine } from "../../lib/promos";

/* ------------------------------------------------------------------ */
/* Shared print plumbing                                               */
/* ------------------------------------------------------------------ */

const L = (lang: Lang) => (ar: string, en: string) => (lang === "ar" ? ar : en);
const pickL = (lang: Lang) => (o: { nameAr?: string; nameEn?: string }) => (lang === "ar" ? (o.nameAr ?? o.nameEn ?? "") : (o.nameEn ?? o.nameAr ?? ""));
const dateL = (lang: Lang, iso: string, withTime = false) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleString(lang === "ar" ? "ar-SY-u-nu-latn" : "en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });

/**
 * Print-only rules for every print view: white page, no buttons, and nothing but the app itself,
 * so icons that browser extensions add to every page (they sit outside #root) never reach the paper.
 */
const PRINT_CSS =
  "html, body { background: #fff !important; color: #000 !important; margin: 0 !important; padding: 0 !important; } " +
  "@media print { .no-print { display: none !important; } body > *:not(#root), html > *:not(head):not(body) { display: none !important; } " +
  // the app shell's full-height html/body/#root must not stretch the paper or spill a second page
  "html, body, #root { height: auto !important; min-height: 0 !important; overflow: visible !important; } }";

/** Waits for web fonts and every image on the page (the logo), so the receipt is measured and printed at its final size. */
async function whenPrintReady() {
  try {
    await document.fonts?.ready;
  } catch {
    /* no font API: print anyway */
  }
  const imgs = Array.from(document.querySelectorAll<HTMLImageElement>("#print-root img"));
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.addEventListener("load", () => res(), { once: true });
            img.addEventListener("error", () => res(), { once: true });
            setTimeout(res, 3000); // a slow logo never blocks the sale
          }),
    ),
  );
}

/** Sets the paper size and prints once when `ready` turns true. */
function usePrintOnce(ready: boolean, page: string) {
  const done = useRef(false);
  useEffect(() => {
    const st = document.createElement("style");
    st.textContent = `@page { ${page} } ${PRINT_CSS}`;
    document.head.appendChild(st);
    return () => st.remove();
  }, [page]);
  useEffect(() => {
    if (!ready || done.current) return;
    const t = setTimeout(() => {
      if (done.current) return;
      done.current = true;
      window.print();
    }, 450);
    return () => clearTimeout(t);
  }, [ready]);
}

/**
 * Chrome ignores a hidden frame's own @page rule when the frame prints itself: it falls back to the driver's
 * 82×200 mm paper and default margins, and prints the date, title and web address in them. So inside the cashier's
 * frame the finished receipt goes up to the cashier page (see cashier/printer.tsx), which prints it at the exact size.
 */
function handToCashier(widthMm: number, heightMm: number) {
  if (window.parent === window) return false;
  const root = document.getElementById("print-root");
  if (!root) return false;
  try {
    const msg: ReceiptHandoff = { type: "jjs-print", html: root.outerHTML, dir: root.closest("[dir]")?.getAttribute("dir") ?? "ltr", widthMm, heightMm };
    window.parent.postMessage(msg, window.location.origin);
    return true;
  } catch {
    return false;
  }
}

/** A label or receipt job: which printer it needs and its paper size. `heightMm: "auto"` measures the receipt. */
interface Job {
  kind: PrintKind;
  widthMm: number;
  heightMm: number | "auto";
}
type Stage = "idle" | "swap" | "printing" | "done" | "error";

/**
 * Like usePrintOnce, but in the desktop app a label or receipt goes straight to this PC's chosen printer.
 * When labels and receipts share one printer and the other roll is in, it first asks to swap the roll.
 * Anywhere else (a browser, no printer chosen, A4) it opens the normal print window.
 */
function useSmartPrint(ready: boolean, page: string, job: Job | null) {
  const styleRef = useRef<HTMLStyleElement | null>(null);
  const done = useRef(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState<RollState | null>(null);
  const cfg = useMemo(readDevicePrinters, []);
  const api = desktop();
  const device = job ? cfg[job.kind] : "";
  const direct = !!(api && job && device && cfg.direct);

  useEffect(() => {
    const st = document.createElement("style");
    st.textContent = `@page { ${page} } ${PRINT_CSS}`;
    document.head.appendChild(st);
    styleRef.current = st;
    return () => st.remove();
  }, [page]);

  /** Sets the page to the job's exact size (receipts measured), so neither Electron nor Chrome's print window needs a paper size picked. */
  const exactPage = (j: Job) => {
    let height = j.heightMm;
    if (height === "auto") {
      const root = document.getElementById("print-root");
      // px → mm, plus a few mm so the last line clears the tear bar
      height = Math.ceil(((root?.offsetHeight ?? 400) * 25.4) / 96) + 4;
    }
    if (styleRef.current) styleRef.current.textContent = `@page { size: ${j.widthMm}mm ${height}mm; margin: 0 } ${PRINT_CSS}`;
    return height;
  };

  const send = async () => {
    if (!job) return;
    const height = exactPage(job);
    if (!direct || !api) {
      setStage("idle");
      // inside the cashier's hidden frame: hand the receipt to the cashier page, which prints it itself
      if (handToCashier(job.widthMm, height)) return;
      // browser (or no printer chosen): the print window opens at the right size; the hint says which printer to pick
      window.print();
      return;
    }
    setStage("printing");
    const r = await api.print({ deviceName: device, widthMm: job.widthMm, heightMm: height });
    if (r.ok) {
      setStage("done");
      if (window.opener) setTimeout(() => window.close(), 1500);
    } else {
      setError(r.error ?? "");
      setStage("error");
    }
  };

  const start = async () => {
    await whenPrintReady();
    if (!job) {
      window.print();
      return;
    }
    // inside the cashier's hidden frame the cashier page already asked for the roll: a swap prompt here would never be seen
    if (cfg.sharedRoll && window.parent === window) {
      try {
        const r = await getRoll();
        if (r.roll !== job.kind) {
          setLoaded(r);
          setStage("swap");
          return;
        }
      } catch {
        /* server unreachable: print anyway rather than block the sale */
      }
    }
    await send();
  };

  const swapped = async () => {
    if (!job) return;
    try {
      await setRoll(job.kind);
    } catch {
      /* the print still goes out; the next job will ask again */
    }
    await send();
  };

  // Exact size and zero margin as soon as the content is there, so even Ctrl+P gets no browser header/footer.
  useEffect(() => {
    if (!ready || !job) return;
    const f = requestAnimationFrame(() => exactPage(job));
    return () => cancelAnimationFrame(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, job?.kind, job?.widthMm, job?.heightMm]);

  useEffect(() => {
    if (!ready || done.current) return;
    // mark "done" only when the timer fires: a cleared timer (React re-running effects) must not eat the print
    const t = setTimeout(() => {
      if (done.current) return;
      done.current = true;
      void start();
    }, 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const panel = (
    <PrintStatus
      stage={stage}
      job={job}
      device={device || (job ? DEFAULT_PRINTER[job.kind] : "")}
      direct={direct}
      loaded={loaded}
      error={error}
      onSwapped={swapped}
      onCancel={() => setStage("idle")}
    />
  );
  return { print: () => void start(), dialog: () => window.print(), direct, panel };
}

const ROLL_NAME: Record<PrintKind, [string, string]> = { label: ["رول الملصقات", "label roll"], receipt: ["رول الفواتير 80 ملم", "80 mm receipt roll"] };
/** The Windows names set up for the XP-236B; used in the browser hint when this PC has none saved. */
const DEFAULT_PRINTER: Record<PrintKind, string> = { label: "XP-236B Labels", receipt: "XP-236B Invoices" };

function PrintStatus({
  stage,
  job,
  device,
  direct,
  loaded,
  error,
  onSwapped,
  onCancel,
}: {
  stage: Stage;
  job: Job | null;
  device: string;
  direct: boolean;
  loaded: RollState | null;
  error: string;
  onSwapped: () => void;
  onCancel: () => void;
}) {
  const { tr } = useI18n();
  if (!job) return null;
  if (stage === "idle") {
    if (direct) return null;
    // browser: the print window can't be told which printer, so say it plainly
    return (
      <div className="no-print mx-2 mb-3 rounded-lg border border-line bg-sunken px-3 py-2 text-sm" role="note">
        <b>{tr("بنافذة الطباعة:", "In the print window:")}</b> {tr("الطابعة", "Printer")} <b className="ltr">{device}</b> · {tr("الهوامش «بلا»", "Margins “None”")} ·{" "}
        {tr("شيل «الرأس والتذييل»", "untick “Headers and footers”")}
      </div>
    );
  }
  if (stage === "swap") {
    const need = ROLL_NAME[job.kind];
    const have = ROLL_NAME[loaded?.roll ?? (job.kind === "label" ? "receipt" : "label")];
    return (
      <div className="no-print fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
        <div className="card grid w-full max-w-sm gap-3 text-center">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-brand/10 text-3xl text-brand" aria-hidden>
            <G n="refresh" />
          </div>
          <h2 className="text-lg font-bold">{tr("بدّل الرول أولاً", "Swap the roll first")}</h2>
          <p className="text-sm">
            {tr(`بالطابعة هلق ${have[0]}. هالطباعة بدها ${need[0]}.`, `The ${have[1]} is in the printer. This print needs the ${need[1]}.`)}
          </p>
          <ol className="grid gap-1 text-start text-sm">
            <li>1. {tr(`طلّع ${have[0]} وحط ${need[0]}`, `Take out the ${have[1]} and put in the ${need[1]}`)}</li>
            <li>2. {tr("سكّر الغطا واضغط FEED لحتى تزمّر", "Close the cover and hold FEED until it beeps")}</li>
            <li>3. {tr("اضغط «بدّلت، اطبع»", "Press “Swapped, print”")}</li>
          </ol>
          {loaded?.changedBy && (
            <p className="text-xs text-faint">
              {tr(`آخر تبديل: ${loaded.changedBy}`, `Last swapped by ${loaded.changedBy}`)}
            </p>
          )}
          <div className="grid gap-2">
            <button className="btn btn-primary min-h-[48px] text-base" onClick={onSwapped}>
              {tr("بدّلت، اطبع", "Swapped, print")}
            </button>
            <button className="btn btn-ghost" onClick={onCancel}>
              {tr("إلغاء", "Cancel")}
            </button>
          </div>
        </div>
      </div>
    );
  }
  const tone = stage === "error" ? "text-bad" : stage === "done" ? "text-good" : "text-muted";
  return (
    <div className={`no-print mx-2 mb-3 rounded-lg bg-sunken px-3 py-2 text-center text-sm font-semibold ${tone}`} role="status">
      {stage === "printing" && tr(`عم يطبع على ${device}…`, `Printing on ${device}…`)}
      {stage === "done" && (
        <>
          <G n="check" /> {tr(`انبعتت على ${device}`, `Sent to ${device}`)}
        </>
      )}
      {stage === "error" && (
        <>
          {tr("ما زبطت الطباعة", "Printing didn't work")}: {error || "—"}
          <button className="btn ms-2 px-2 py-1 text-xs" onClick={() => window.print()}>
            {tr("افتح نافذة الطباعة", "Open print window")}
          </button>
        </>
      )}
    </div>
  );
}

function Toolbar({ children, onPrint, onDialog }: { children?: ReactNode; onPrint?: () => void; onDialog?: () => void }) {
  const { tr } = useI18n();
  return (
    <div className="no-print mb-4 flex flex-wrap items-center gap-2 border-b border-line bg-surface p-2">
      <button className="btn btn-primary px-3 py-1.5" onClick={onPrint ?? (() => window.print())}>
        {tr("اطبع", "Print")}
      </button>
      {onDialog && (
        <button className="btn px-3 py-1.5" onClick={onDialog} title={tr("اختار الطابعة بنفسك", "Pick the printer yourself")}>
          {tr("نافذة الطباعة…", "Print window…")}
        </button>
      )}
      {children}
      <button className="btn btn-ghost ms-auto px-3 py-1.5" onClick={() => (window.opener ? window.close() : window.history.back())}>
        {tr("إغلاق", "Close")}
      </button>
    </div>
  );
}

function Loading() {
  return <p className="p-6 text-center text-faint">…</p>;
}

function Logo({ s, className, style }: { s: AppSettings | null; className: string; style?: CSSProperties }) {
  return <img src={s?.business.logo || "/logo.png"} alt="" className={className} style={style} />;
}

/* ------------------------------------------------------------------ */
/* Receipt / invoice                                                   */
/* ------------------------------------------------------------------ */

interface Receipt {
  business: AppSettings["business"];
  printing: AppSettings["printing"];
  order: OrderRow & { taxes: AppliedTax[] };
  lines: { id: string; nameAr: string; nameEn: string; qty: number; freeQty: number; unitPrice: number; lineTotal: number; discount?: number; discountRule?: string; options: LineOption[] }[];
  client: { id: string; name: string; phone: string; address: string; contactPerson: string; language: Lang; balanceUsd: number; template: InvoiceTemplate; customTemplate: boolean } | null;
  loyalty: { enabled: boolean; buyQty: number; progress: number; available: number } | null;
  payment: { paid: number; remaining: number };
  account: { beforeUsd: number; afterUsd: number; nowUsd: number } | null;
  /** Signed key for the digital receipt page at /r/<link>. */
  link?: string;
}

export function PrintReceipt() {
  const { id } = useParams();
  const [sp, setSp] = useSearchParams();
  const ui = useI18n();
  const toast = useToast();
  const { s } = useAppSettings();
  const r = useData<{ receipt: Receipt }>(`/orders/${id}/receipt`);
  const rc = r.data?.receipt;
  const tpl = rc?.client?.template ?? INVOICE_TEMPLATE_DEFAULTS;
  const [editing, setEditing] = useState(false);
  const chosen = sp.get("size") ?? (tpl.size !== "default" ? tpl.size : null) ?? s?.printing.invoiceSize ?? rc?.printing.invoiceSize ?? "thermal";
  // editing works on the A4 page
  const size = editing || chosen === "a4" ? "a4" : "thermal";
  const width = rc?.printing.receiptWidthMm ?? 80;
  const sp2 = useSmartPrint(
    !!rc,
    size === "a4" ? "size: A4; margin: 12mm" : `size: ${width}mm 200mm; margin: 0`,
    size === "a4" ? null : { kind: "receipt", widthMm: width, heightMm: "auto" },
  );
  const lang: Lang = rc?.client?.language ?? ui.lang;
  const fresh = useCallback(() => (rc ? docFromReceipt(rc, lang, s, rc.client?.template ?? INVOICE_TEMPLATE_DEFAULTS) : null), [rc, lang, s]);
  const [doc, setDoc] = useState<InvoiceDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => setDoc(fresh()), [fresh]);
  usePrintClean(setEditing);
  // a clean name in case the print window ever shows its header, and for "Save as PDF"
  useEffect(() => {
    const before = document.title;
    document.title = "JJ's Receipt";
    return () => {
      document.title = before;
    };
  }, []);
  if (r.error) return <p className="p-6 text-bad">{ui.err(r.error)}</p>;
  if (!rc || !doc) return <Loading />;
  const t = L(lang);
  const o = rc.order;
  const m = (v: number) => money(v, o.currency, lang);
  const tot = docTotals(doc);
  const summary = [
    `${pickL(lang)(rc.business)} · ${t("فاتورة", "Invoice")} #${o.number}`,
    `${t("المجموع", "Total")}: ${m(tot.total)}`,
    tot.paid ? `${t("المدفوع", "Paid")}: ${m(tot.paid)}` : "",
    tot.remaining ? `${t("الباقي", "Remaining")}: ${m(tot.remaining)}` : "",
    rc.account && !doc.edited ? `${t("رصيدكم", "Your balance")}: ${usd(rc.account.afterUsd)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const saveDesign = async () => {
    if (!rc.client) return;
    setSaving(true);
    try {
      await put(`/clients/${rc.client.id}/invoice-template`, { template: designOf(doc, tpl, rc, lang) });
      toast(ui.tr("انحفظ التصميم. كل فواتير هالزبون رح تطلع هيك.", "Design saved. Every invoice for this client will look like this."));
    } catch (e) {
      toast(ui.err(e), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="bg-white" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar onPrint={sp2.print} onDialog={sp2.direct ? sp2.dialog : undefined}>
        <div className="inline-flex rounded-lg bg-sunken p-0.5" role="group">
          {(["thermal", "a4"] as const).map((k) => (
            <button
              key={k}
              disabled={editing}
              className={`rounded-md px-2.5 py-1 text-sm font-semibold ${size === k ? "bg-surface shadow-sm" : "text-muted"}`}
              onClick={() => {
                const n = new URLSearchParams(sp);
                n.set("size", k);
                setSp(n, { replace: true });
              }}
            >
              {k === "a4" ? "A4" : ui.tr(`حراري ${width} ملم`, `Thermal ${width} mm`)}
            </button>
          ))}
        </div>
        <button className={`btn px-3 py-1.5 ${editing ? "btn-primary" : ""}`} onClick={() => setEditing(!editing)}>
          {editing ? (
            <>
              <G n="check" /> {ui.tr("خلص التعديل", "Done editing")}
            </>
          ) : (
            <>
              <G n="pencil" /> {ui.tr("عدّل الفاتورة", "Edit invoice")}
            </>
          )}
        </button>
        {rc.client?.phone && (
          <a className="btn px-3 py-1.5" href={waLink(rc.client.phone, summary)} target="_blank" rel="noreferrer">
            {ui.tr("واتساب", "WhatsApp")}
          </a>
        )}
      </Toolbar>
      {sp2.panel}
      {editing && (
        <InvoiceEditBar
          d={doc}
          set={(patch) => setDoc({ ...doc, ...patch })}
          clientName={rc.client?.name ?? null}
          onSaveDesign={rc.client ? () => void saveDesign() : null}
          onReset={() => {
            setDoc(fresh());
            setVersion((v) => v + 1);
          }}
          saving={saving}
          ui={ui.tr}
        />
      )}
      {size === "a4" ? <InvoiceA4View key={version} d={doc} editing={editing} set={(patch) => setDoc({ ...doc, ...patch })} /> : <ReceiptThermal rc={rc} lang={lang} s={s} width={width} tpl={tpl} />}
    </div>
  );
}

/** Printing while still editing: drop the edit boxes first so the paper shows plain text. */
function usePrintClean(setEditing: (v: boolean) => void) {
  useEffect(() => {
    const before = () => flushSync(() => setEditing(false));
    window.addEventListener("beforeprint", before);
    return () => window.removeEventListener("beforeprint", before);
  }, [setEditing]);
}

/** The words a template replaces, in the invoice's language. */
const defaultTitle = (lang: Lang) => L(lang)("فاتورة مبيع", "Sales invoice");
const defaultFooter = (rc: Pick<Receipt, "printing">, lang: Lang) => (lang === "ar" ? rc.printing.receiptFooterAr : rc.printing.receiptFooterEn);

/** A printed order → an editable document, with the client's design applied. */
function docFromReceipt(rc: Receipt, lang: Lang, s: AppSettings | null, tpl: InvoiceTemplate): InvoiceDoc {
  const t = L(lang);
  const pk = pickL(lang);
  const o = rc.order;
  const bw = (v: number) => balanceWords(v, lang, o.fxRate, o.currency === "SYP");
  const c = rc.client;
  // Gift pieces print at 0 ("Gift · worth …"): their value comes out of the subtotal and the discount alike,
  // so the lines add up to the subtotal and the total stays what was charged.
  const giftValue = rc.lines.filter(isGiftLine).reduce((sum, l) => sum + l.lineTotal, 0);
  const discount = Math.max(0, o.discount - giftValue);
  const reasonWords = discountWords(o.discountReason.split(",").filter((x) => x !== "offer:gift").join(","), t);
  return {
    lang,
    currency: o.currency,
    logoSrc: s?.business.logo || rc.business.logo || "/logo.png",
    businessName: pk(rc.business),
    businessLines: [rc.business.phone, rc.business.address].filter(Boolean).join("\n"),
    title: tpl.title || defaultTitle(lang),
    numberText: `# ${o.number}`,
    dateText: dateL(lang, o.createdAt ?? o.businessDate, true),
    billTo: c ? [c.name, c.contactPerson, c.phone, c.address].filter(Boolean).join("\n") : t("زبون عابر", "Walk-in client"),
    meta: [
      o.method ? `${t("طريقة الدفع", "Payment")}: ${pk(o.method)}` : "",
      o.fulfilment === "delivery" ? `${t("توصيل", "Delivery")}${o.assignedName ? ` · ${o.assignedName}` : ""}` : "",
      o.type !== "normal" ? discountWords(o.type, t) : "",
    ]
      .filter(Boolean)
      .join("\n"),
    intro: tpl.intro,
    lines: rc.lines.map((l) =>
      isGiftLine(l)
        ? { key: l.id, name: pk(l), sub: `${t("هدية", "Gift")} · ${t("قيمتها", "worth")} ${money(l.lineTotal, o.currency, lang)}`, qty: l.qty, unitPrice: 0 }
        : {
      key: l.id,
      name: pk(l),
      sub: [
        lineOptions(l, lang) ? `+ ${lineOptions(l, lang)}` : "",
        l.freeQty > 0 ? t(`منها ${l.freeQty} مجاناً`, `${l.freeQty} free`) : "",
        (l.discount ?? 0) > 0 ? `${t("خصم", "Discount")} ${lineRuleWords(l.discountRule, (n) => money(n, o.currency, lang), t)} (−${money(l.discount ?? 0, o.currency, lang)})` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      qty: l.qty,
      unitPrice: l.unitPrice,
          },
    ),
    discountLabel: `${t("خصم", "Discount")}${reasonWords ? ` (${reasonWords})` : ""}`,
    discount,
    taxes: o.taxes.map((x, i) => ({ key: `${x.id ?? i}`, label: `${pk(x)}${x.kind === "percent" ? ` ${x.value}%` : ""}`, amount: x.amount })),
    deliveryFee: o.deliveryFee,
    paid: rc.payment.paid,
    paidFull: rc.payment.remaining === 0 && rc.payment.paid > 0,
    account: rc.account ? { before: bw(rc.account.beforeUsd), after: bw(rc.account.afterUsd) } : null,
    usdText: o.currency === "SYP" && o.fxRate && showsUsd() ? usd(o.totalUsd) : null,
    note: o.note ?? "",
    footer: tpl.footer || defaultFooter(rc, lang),
    cancelled: o.status === "cancelled",
    fixed: { subtotal: Math.max(0, o.subtotal - giftValue), total: o.total, remaining: rc.payment.remaining },
    edited: false,
    t: tpl,
  };
}

/** What "Save as this client's design" keeps: never the items or amounts of one invoice. */
function designOf(d: InvoiceDoc, base: InvoiceTemplate, rc: Pick<Receipt, "printing">, lang: Lang): InvoiceTemplate {
  return {
    ...base,
    ...d.t,
    // the standard words stay "standard", so a later change in Settings still reaches this client
    title: d.title === defaultTitle(lang) ? "" : d.title,
    footer: d.footer === defaultFooter(rc, lang) ? "" : d.footer,
    intro: d.intro,
    size: base.size === "default" ? "a4" : base.size,
  };
}

/** Design a client's invoices before they have any: a sample invoice, ready to edit. */
export function PrintInvoiceDesign() {
  const { id } = useParams();
  const ui = useI18n();
  const toast = useToast();
  const { s } = useAppSettings();
  const r = useData<{ client: { id: string; name: string; phone: string; address: string; contactPerson: string; receiptLanguage: Lang; invoiceTemplate: string } }>(`/clients/${id}`);
  const c = r.data?.client;
  usePrintOnce(false, "size: A4; margin: 12mm");
  const lang: Lang = c?.receiptLanguage ?? ui.lang;
  const fresh = useCallback((): InvoiceDoc | null => {
    if (!c || !s) return null;
    const t = L(lang);
    const tpl = readInvoiceTemplate(c.invoiceTemplate);
    const cur = s.defaultCurrency;
    const p = cur === "SYP" ? 25000 : 2.5;
    const rc: Receipt = {
      business: s.business as Receipt["business"],
      printing: s.printing,
      order: {
        number: 1001,
        businessDate: today(),
        createdAt: new Date().toISOString(),
        currency: cur,
        fxRate: null,
        subtotal: p * 15,
        discount: 0,
        discountReason: "",
        deliveryFee: 0,
        total: p * 15,
        totalUsd: 0,
        taxes: [],
        type: "normal",
        status: "done",
        fulfilment: "delivery",
        note: "",
      } as unknown as Receipt["order"],
      lines: [
        { id: "a", nameAr: "سندويشة دجاج", nameEn: "Chicken sandwich", qty: 10, freeQty: 0, unitPrice: p, lineTotal: p * 10, options: [] },
        { id: "b", nameAr: "سندويشة حلوم", nameEn: "Halloumi sandwich", qty: 5, freeQty: 0, unitPrice: p, lineTotal: p * 5, options: [] },
      ],
      client: { id: c.id, name: c.name, phone: c.phone, address: c.address, contactPerson: c.contactPerson, language: lang, balanceUsd: 0, template: tpl, customTemplate: !!c.invoiceTemplate },
      loyalty: null,
      payment: { paid: 0, remaining: p * 15 },
      account: { beforeUsd: 0, afterUsd: -(cur === "USD" ? p * 15 : 0), nowUsd: 0 },
    };
    const d = docFromReceipt(rc, lang, s, tpl);
    return { ...d, meta: t("مثال: هيك رح تطلع فواتير هالزبون", "Sample: this is how this client's invoices will look") };
  }, [c, s, lang]);
  const [doc, setDoc] = useState<InvoiceDoc | null>(null);
  const [version, setVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [size, setSize] = useState<InvoiceTemplate["size"]>("default");
  useEffect(() => {
    setDoc(fresh());
    if (c) setSize(readInvoiceTemplate(c.invoiceTemplate).size);
  }, [fresh, c]);
  if (r.error) return <p className="p-6 text-bad">{ui.err(r.error)}</p>;
  if (!c || !doc || !s) return <Loading />;
  const save = async (template: InvoiceTemplate | null) => {
    setSaving(true);
    try {
      await put(`/clients/${c.id}/invoice-template`, { template });
      toast(template ? ui.tr("انحفظ التصميم.", "Design saved.") : ui.tr("رجعت للفاتورة العادية.", "Back to the standard invoice."));
      if (!template) void r.reload();
    } catch (e) {
      toast(ui.err(e), "error");
    } finally {
      setSaving(false);
    }
  };
  const base = readInvoiceTemplate(c.invoiceTemplate);
  return (
    <div className="bg-white" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar>
        <span className="font-semibold">{ui.tr(`تصميم فواتير ${c.name}`, `${c.name}: invoice design`)}</span>
        <label className="inline-flex items-center gap-1.5 text-sm">
          {ui.tr("الورق", "Paper")}
          <select className="input !w-auto !py-1" value={size} onChange={(e) => setSize(e.target.value as InvoiceTemplate["size"])}>
            <option value="default">{ui.tr("حسب الإعدادات", "As in Settings")}</option>
            <option value="a4">A4</option>
            <option value="thermal">{ui.tr("حراري", "Thermal")}</option>
          </select>
        </label>
        {c.invoiceTemplate && (
          <button className="btn btn-ghost px-3 py-1.5 text-sm" disabled={saving} onClick={() => void save(null)}>
            {ui.tr("رجّع الفاتورة العادية", "Back to the standard invoice")}
          </button>
        )}
      </Toolbar>
      <InvoiceEditBar
        d={doc}
        set={(patch) => setDoc({ ...doc, ...patch })}
        clientName={c.name}
        designing
        onSaveDesign={() => void save({ ...designOf(doc, base, { printing: s.printing }, lang), size })}
        onReset={() => {
          setDoc(fresh());
          setVersion((v) => v + 1);
        }}
        saving={saving}
        ui={ui.tr}
      />
      <InvoiceA4View key={version} d={doc} editing set={(patch) => setDoc({ ...doc, ...patch })} />
    </div>
  );
}

/**
 * −14.2 → "owes $14.20", +3 → "credit $3.00" (in USD, plus SYP when the invoice is in SYP).
 * While the dollar is hidden usd() already prints pounds, so the amount is shown once.
 */
function balanceWords(vUsd: number, lang: Lang, rate: number | null, syp: boolean) {
  const t = L(lang);
  const amt = (v: number) => (syp && rate && showsUsd() ? `${usd(v)} (${money(v * rate, "SYP", lang)})` : usd(v));
  if (vUsd < -0.009) return `${t("عليه", "owes")} ${amt(-vUsd)}`;
  if (vUsd > 0.009) return `${t("له", "credit")} ${amt(vUsd)}`;
  return t("صفر", "zero");
}

function Cancelled({ lang }: { lang: Lang }) {
  return <div className="my-2 border-4 border-black py-1 text-center text-2xl font-black tracking-widest">{L(lang)("ملغاة", "CANCELLED")}</div>;
}

function lineOptions(l: Receipt["lines"][number], lang: Lang) {
  return l.options.length ? l.options.map((x) => pickL(lang)(x)).join("، ") : "";
}

/** What a thermal head can actually burn: 58 mm paper → 48 mm, 80 mm paper → 72 mm. Wider content gets cut at the edge. */
const PRINTABLE_MM: Record<number, number> = { 58: 48, 80: 72 };
/**
 * The widest the text may run, centred on the full-width page. A few mm narrower than the head on purpose: the
 * driver's paper ("Receipt 58" is really 82 mm) never sits exactly on the roll, and a receipt that ran edge to edge
 * lost its first Arabic letters on the right.
 */
const SAFE_MM: Record<number, number> = { 58: 44, 80: 66 };

/** Content width and sideways shift for a thermal receipt, from Settings → Printing. */
export function receiptBox(p: Partial<AppSettings["printing"]> | undefined, width: number, override?: { side?: number; x?: number }) {
  const side = override?.side ?? p?.receiptSideMm ?? 4;
  const x = override?.x ?? p?.receiptOffsetXMm ?? 0;
  // the shifted box must still sit inside the page (1 mm spare each side), or the shift itself cuts the text
  const content = Math.max(30, Math.min(width - 2 * side, SAFE_MM[width] ?? width - 14, width - 2 * (Math.abs(x) + 1)));
  return { content, x };
}

/**
 * The receipt is laid out at the full design width (72 mm on 80 mm paper) and then shrunk as one piece to the strip
 * from Settings → Printing. Without this, a narrower strip (the XP-236B head burns only ~56 mm of an 80 mm roll) keeps
 * every font, the QR and the totals at full size, so they spill past the strip and get cut on both sides.
 */
function ReceiptFit({ width, content, children }: { width: number; content: number; children: ReactNode }) {
  const design = PRINTABLE_MM[width] ?? width - 8;
  if (content >= design - 0.001) return <>{children}</>;
  // the strip is narrower than the design: shrink the whole receipt into what's left inside the side padding
  return <div style={{ width: `${design}mm`, zoom: (content - 2 * RECEIPT_PAD_MM) / design }}>{children}</div>;
}

/** Inner space on both sides of the receipt, inside the paper width (never on @page: any page margin brings back the browser's header and footer). */
const RECEIPT_PAD_MM = 2;

/**
 * The receipt box. `--paper-width` (set from Settings → Printing: 72 mm on 80 mm paper, 48 mm on 58 mm paper) is the
 * one width everything follows; `max-width: 100%` lets it shrink rather than get cut if the print window ever adds a margin.
 */
const RECEIPT_CSS = `
.receipt-paper { width: var(--paper-width, 72mm); max-width: 100%; box-sizing: border-box; padding-left: ${RECEIPT_PAD_MM}mm; padding-right: ${RECEIPT_PAD_MM}mm; overflow: hidden; }
.receipt-paper *, .receipt-paper *::before, .receipt-paper *::after { box-sizing: border-box; }
.receipt-paper .receipt-wrap { overflow-wrap: anywhere; word-break: break-word; }
.receipt-paper .receipt-items { width: 100%; table-layout: fixed; border-collapse: collapse; }
.receipt-paper .receipt-items td, .receipt-paper .receipt-items th { padding-left: 0; padding-right: 0; vertical-align: baseline; }
.receipt-paper svg, .receipt-paper img { max-width: 100%; }
`;

/** Tahoma: crisp at small sizes on a 203 dpi head, and it has Arabic. Pure black, no smoothing greys. */
const RECEIPT_STYLE = { fontFamily: 'Tahoma, "Segoe UI", Arial, sans-serif', color: "#000", WebkitFontSmoothing: "none", printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" } as const;
/** Logos are often grey line art; push them to solid black so the head prints them sharp. */
const LOGO_INK = { filter: "grayscale(1) contrast(4) brightness(0.85)" } as const;

/** A QR code as one crisp SVG path (no image smoothing), sized in mm for the thermal head. */
function Qr({ text, sizeMm }: { text: string; sizeMm: number }) {
  const { n, d } = useMemo(() => {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const count = q.getModuleCount();
    let path = "";
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (q.isDark(r, c)) path += `M${c},${r}h1v1h-1z`;
    return { n: count, d: path };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${n} ${n}`} style={{ width: `${sizeMm}mm`, height: `${sizeMm}mm` }} shapeRendering="crispEdges" aria-hidden>
      <path d={d} fill="#000" />
    </svg>
  );
}

/**
 * A millimetre ruler across the whole page, for the test invoice: a long tick and number every 5 mm, short ticks
 * every mm. Whatever numbers make it onto the paper show exactly which part of the page the printer can burn.
 */
function PageRuler({ mm }: { mm: number }) {
  const ticks = Array.from({ length: Math.floor(mm) + 1 }, (_, i) => i);
  return (
    <svg viewBox={`0 0 ${mm} 9`} style={{ width: `${mm}mm`, height: "9mm", display: "block", direction: "ltr" }} direction="ltr" shapeRendering="crispEdges" aria-hidden>
      <rect x="0" y="0" width={mm} height="0.5" fill="#000" />
      {ticks.map((i) => (
        <rect key={i} x={Math.min(i, mm - 0.35)} y="0" width="0.35" height={i % 5 === 0 ? 3.2 : 1.6} fill="#000" />
      ))}
      {ticks
        .filter((i) => i % 5 === 0)
        .map((i) => (
          <text key={`n${i}`} x={i} y="7.4" fontSize="3" fontWeight="700" fontFamily="Tahoma, Arial, sans-serif" textAnchor={i === 0 ? "start" : i >= mm - 2 ? "end" : "middle"} fill="#000">
            {i}
          </text>
        ))}
    </svg>
  );
}

/** Bottom of every receipt: thanks, then one QR that opens the full invoice (every item, add-on and discount) on the phone. */
function ReceiptFooter({ p, lang, linkUrl }: { p: Partial<AppSettings["printing"]>; lang: Lang; linkUrl?: string }) {
  const t = L(lang);
  const thanks = lang === "ar" ? p.receiptFooterAr : p.receiptFooterEn;
  return (
    <div className="text-center">
      {linkUrl && (
        <div className="receipt-wrap mb-2 leading-tight">
          <div className="mx-auto w-fit">
            <Qr text={linkUrl} sizeMm={24} />
          </div>
          <div className="mt-1 text-[13px] font-bold">{t("امسح وشوف الفاتورة كاملة", "Scan for the full invoice")}</div>
          <div className="text-[11px]">{t("كل الأصناف والإضافات والخصومات", "Every item, add-on and discount")}</div>
        </div>
      )}
      {thanks && <div className="receipt-wrap whitespace-pre-line text-[15px] font-bold">{thanks}</div>}
    </div>
  );
}

/**
 * The paper invoice in a classic, centred layout: logo, shop and client; order number, payment and time; then item and
 * quantity, the total and one QR, between dashed rules. Prices per line, add-ons, discounts and
 * payments live on the digital invoice behind the QR.
 */
function ReceiptThermal({ rc, lang, s, width, tpl }: { rc: Receipt; lang: Lang; s: AppSettings | null; width: number; tpl: InvoiceTemplate }) {
  const t = L(lang);
  const pk = pickL(lang);
  const o = rc.order;
  const m = (v: number) => money(v, o.currency, lang);
  const box = receiptBox(rc.printing, width);
  const when = new Date(o.createdAt ?? `${o.businessDate}T12:00:00`);
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${pad(when.getDate())}/${pad(when.getMonth() + 1)}/${when.getFullYear()} · ${pad(when.getHours())}:${pad(when.getMinutes())}`;
  const pay = o.status === "cancelled" ? null : o.method ? pk(o.method) : o.paymentStatus === "free" ? t("مجاني", "Free") : null;
  const rule = <div className="my-2 border-t-2 border-dashed border-black" />;
  return (
    <div
      id="print-root"
      className="receipt-paper mx-auto bg-white pb-3 pt-1 leading-snug"
      style={{ ...RECEIPT_STYLE, ["--paper-width" as string]: `${box.content}mm`, transform: box.x ? `translateX(${box.x}mm)` : undefined }}
    >
      <style>{RECEIPT_CSS}</style>
      <ReceiptFit width={width} content={box.content}>
      {/* Header, all centred: logo, shop, client */}
      <div className="receipt-wrap text-center leading-tight">
        {tpl.showLogo && <Logo s={s} className="mx-auto mb-1 block h-14 w-auto max-w-[30mm] object-contain" style={LOGO_INK} />}
        <div className="text-[17px] font-bold">{pk(rc.business)}</div>
        {rc.client && <div className="mt-0.5 text-[13px]">{rc.client.name}</div>}
      </div>
      {rule}
      {/* Order number and how it was paid, then the date and time */}
      <div className="receipt-wrap text-center leading-tight">
        <div className="text-[18px] font-bold">
          {t("الطلب", "Order")} <span className="num ltr">#{o.number}</span>
          {pay && <span className="font-bold"> · {pay}</span>}
        </div>
        <div className="num ltr mt-0.5 text-[12px]">{stamp}</div>
        {o.type !== "normal" && <div className="mt-1 text-[13px] font-bold">★ {discountWords(o.type, t) || o.type}</div>}
      </div>
      {o.status === "cancelled" && <Cancelled lang={lang} />}
      {rule}

      {/* Item … ×qty: fixed columns, so a long name wraps instead of pushing past the paper edge */}
      <table className="receipt-items">
        <colgroup>
          <col style={{ width: "80%" }} />
          <col style={{ width: "20%" }} />
        </colgroup>
        <tbody>
          {rc.lines.map((l) => (
            <tr key={l.id} className="text-[14px]">
              <td className="receipt-wrap py-[3px] text-start leading-tight">
                {pk(l)}
                {isGiftLine(l) && <div className="text-[12px] font-bold">{t("هدية · مجاناً", "Gift · free")}</div>}
              </td>
              <td className="num py-[3px] text-end font-bold">
                <span className="ltr inline-block">×{l.qty}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rule}

      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-[15px] font-bold">{t("المجموع", "Total")}</span>
        {/* may wrap between the number and the currency on narrow (58 mm) paper, never past the edge */}
        <span className="num ltr ms-auto max-w-full text-end text-[19px] font-black">{m(o.total)}</span>
      </div>
      <div className="mt-2 border-t-[3px] border-double border-black" />
      {tpl.intro && <div className="receipt-wrap mt-2 whitespace-pre-line text-center text-[12px]">{tpl.intro}</div>}

      <div className="mt-3">
        <ReceiptFooter p={tpl.footer ? { ...rc.printing, receiptFooterAr: tpl.footer, receiptFooterEn: tpl.footer } : rc.printing} lang={lang} linkUrl={o.status === "cancelled" ? "" : receiptLinkUrl(rc.printing, rc.link)} />
      </div>
      </ReceiptFit>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Label printing (shared by the price labels and the printer test)    */
/* ------------------------------------------------------------------ */

/** Settings → Printing: shift (+ right / down) and inner margin, all in mm. */
interface LabelMargins {
  x: number;
  y: number;
  pad: number;
}
const labelMargins = (p?: AppSettings["printing"]): LabelMargins => ({ x: p?.labelOffsetXMm ?? 0, y: p?.labelOffsetYMm ?? 0, pad: p?.labelPaddingMm ?? 1.2 });

/** One label page: the paper stays put, the content moves by the saved shift. `frame` draws the content's edge (for tests). */
function LabelBox({ w, h, m, children, frame, className = "border border-dashed border-gray-400 print:border-0", pageBreak = true }: { w: number; h: number; m: LabelMargins; children: ReactNode; frame?: boolean; className?: string; pageBreak?: boolean }) {
  return (
    <div
      className={`overflow-hidden bg-white text-black ${className}`}
      style={{ width: `${w}mm`, height: `${h}mm`, ...(pageBreak ? { pageBreakAfter: "always" as const, breakAfter: "page" as const } : {}) }}
    >
      <div className="flex h-full w-full flex-col justify-between" style={{ padding: `${m.pad}mm`, transform: m.x || m.y ? `translate(${m.x}mm, ${m.y}mm)` : undefined }}>
        {frame ? <div className="flex h-full w-full flex-col justify-between border border-black p-[0.6mm]">{children}</div> : children}
      </div>
    </div>
  );
}

function Barcode({ value, height }: { value: string; height: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    try {
      JsBarcode(ref.current, value, { format: "CODE128", height, width: 1.4, margin: 0, fontSize: 10, textMargin: 1, displayValue: true });
    } catch {
      /* invalid code: label still prints without the bars */
    }
  }, [value, height]);
  return <svg ref={ref} className="mx-auto block max-w-full" />;
}

/* ------------------------------------------------------------------ */
/* Printer test (receipt or label)                                     */
/* ------------------------------------------------------------------ */

/**
 * One sample receipt or label at the sizes in the URL (so a size can be tried before saving).
 * The edge marks show whether anything is cut off; the barcode shows whether it scans.
 */
export function PrintTest() {
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { tr } = ui;
  const { s } = useAppSettings();
  const kind = sp.get("kind") === "label" ? "label" : "receipt";
  const clamp = (v: string | null, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Number(v) || d));
  const width = clamp(sp.get("width"), 58, 80, s?.printing.receiptWidthMm ?? 58) === 80 ? 80 : 58;
  const w = clamp(sp.get("w"), 20, 120, s?.printing.labelWidthMm ?? 50);
  const h = clamp(sp.get("h"), 15, 120, s?.printing.labelHeightMm ?? 30);
  // margins from the URL too, so the Settings screen can test them before saving
  const num0 = (k: string, lo: number, hi: number, d: number) => {
    const v = sp.get(k);
    return v === null || v === "" || !Number.isFinite(Number(v)) ? d : Math.min(hi, Math.max(lo, Number(v)));
  };
  const saved = labelMargins(s?.printing);
  const m: LabelMargins = { x: num0("ox", -15, 15, saved.x), y: num0("oy", -15, 15, saved.y), pad: num0("pad", 0, 8, saved.pad) };
  const box = receiptBox(s?.printing, width, { side: num0("rm", 0, 25, s?.printing.receiptSideMm ?? 4), x: num0("rx", -15, 15, s?.printing.receiptOffsetXMm ?? 0) });
  const sp2 = useSmartPrint(
    !!s,
    kind === "label" ? `size: ${w}mm ${h}mm; margin: 0` : `size: ${width}mm 200mm; margin: 0`,
    kind === "label" ? { kind: "label", widthMm: w, heightMm: h } : { kind: "receipt", widthMm: width, heightMm: "auto" },
  );
  if (!s) return <Loading />;
  const now = new Date().toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const item = (name: string, qty: string, total: string) => (
    <div className="mb-1.5">
      <div className="text-[15px] font-bold leading-tight">{name}</div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="num ltr text-[14px]">{qty}</span>
        <span className="num ltr text-[15px] font-bold">{total}</span>
      </div>
    </div>
  );
  return (
    <div className="bg-white" dir={ui.lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar onPrint={sp2.print} onDialog={sp2.direct ? sp2.dialog : undefined}>
        <span className="text-sm text-muted">
          {kind === "label" ? tr(`ملصق تجربة · ${w}×${h} ملم`, `Test label · ${w}×${h} mm`) : tr(`فاتورة تجربة · ${width} ملم`, `Test invoice · ${width} mm`)}
        </span>
      </Toolbar>
      {sp2.panel}
      {kind === "label" ? (
        <div className="flex justify-center">
          <LabelBox w={w} h={h} m={m} frame className="border border-dashed border-gray-400 print:border-0" pageBreak={false}>
            <div className="flex justify-between text-[6pt] leading-none" dir="ltr">
              <span>┌ TEST</span>
              <span>{w}×{h}</span>
              <span>┐</span>
            </div>
            <div className="text-center leading-tight">
              <div className="truncate text-[9pt] font-bold" dir="rtl">
                كرواسان زعتر
              </div>
              <div className="truncate text-[7pt]" dir="ltr">
                Zaatar croissant · {money(1.5)}
              </div>
            </div>
            <Barcode value="TEST-123456" height={Math.max(14, Math.round(h * 0.45))} />
          </LabelBox>
        </div>
      ) : (
        <div id="print-root" className="mx-auto bg-white pb-2 pt-1" style={{ ...RECEIPT_STYLE, width: `${width}mm` }}>
          {/* Page ruler (not shifted): the first and last number you can read go into Settings → Printing → Auto-centre */}
          <PageRuler mm={width} />
          <div className="mx-auto leading-snug" style={{ width: `${box.content}mm`, transform: box.x ? `translateX(${box.x}mm)` : undefined }}>
          <ReceiptFit width={width} content={box.content}>
          {/* edge bars: both must print fully, or move it with Settings → Printing */}
          <div className="mt-2 flex justify-between text-[12px] font-bold" dir="ltr">
            <span>|◄ EDGE</span>
            <span>EDGE ►|</span>
          </div>
          <div className="border-t-[3px] border-black" />
          <div className="mt-2 text-center">
            <Logo s={s} className="mx-auto mb-1 h-12 w-auto" style={LOGO_INK} />
            <div className="text-[22px] font-black leading-tight tracking-wide">{ui.pick(s.business)}</div>
            <div className="mt-0.5 text-[14px] font-bold">{tr("فاتورة تجربة", "TEST INVOICE")}</div>
          </div>
          <div className="my-2 border-t-2 border-black" />
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[17px] font-bold">
              {tr("فاتورة", "Invoice")} <span className="num ltr">#0000</span>
            </span>
            <span className="num ltr whitespace-nowrap text-[13px]">{now}</span>
          </div>
          <div className="my-2 border-t-2 border-black" />
          {/* sample prices: money() prints them in pounds while the dollar is hidden */}
          {item("كرواسان زعتر", `2 × ${money(1.5)}`, money(3))}
          {item("Turkey & Cheddar", `1 × ${money(4.25)}`, money(4.25))}
          {item("قهوة عربية", "3 × 15,000", "45,000 ل.س")}
          <div className="my-2 flex items-center justify-between gap-2 rounded-[6px] bg-black px-2 py-1.5 text-white">
            <span className="text-[18px] font-black tracking-wider">{tr("المجموع", "TOTAL")}</span>
            <span className="num ltr text-[24px] font-black">{money(10.75)}</span>
          </div>
          <div className="mb-2 text-center text-[13px] font-bold">{tr("إذا الحافتين مطبوعين كاملين، الإعداد صح ✓", "Both EDGE marks fully printed = setup is right ✓")}</div>
          {/* sample link: shows the code prints and scans; the real one opens that receipt */}
          <ReceiptFooter p={s.printing} lang={ui.lang} linkUrl={receiptLinkUrl(s.printing, "test")} />
          <div className="mt-1 text-center text-[12px] num ltr">
            {width} mm · {box.content} mm {tr("عرض الطباعة", "print width")} · {box.x >= 0 ? "+" : ""}
            {box.x} mm
          </div>
          </ReceiptFit>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Product price labels                                                */
/* ------------------------------------------------------------------ */

interface LabelProduct {
  id: string;
  code: string;
  nameAr: string;
  nameEn: string;
  price: number;
  currency: Currency;
}

/** `?items=<productId>:<copies>,…` — name, price and the product code as a barcode that New Order scans. */
export function PrintProductLabels() {
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { s } = useAppSettings();
  const wanted = useMemo(
    () =>
      (sp.get("items") ?? "")
        .split(",")
        .map((x) => x.split(":"))
        .filter(([id]) => !!id)
        .map(([id, n]) => ({ id: id ?? "", n: Math.max(1, Math.min(500, Math.round(Number(n) || 1))) })),
    [sp],
  );
  const prods = useData<{ rows: LabelProduct[] }>("/menu/products");
  const w = s?.printing.labelWidthMm ?? 50;
  const h = s?.printing.labelHeightMm ?? 30;
  const byId = new Map((prods.data?.rows ?? []).map((p) => [p.id, p]));
  const labels = wanted.flatMap(({ id, n }) => {
    const p = byId.get(id);
    return p ? Array.from({ length: n }, (_, i) => ({ p, key: `${id}-${i}` })) : [];
  });
  const sp2 = useSmartPrint(!!prods.data && !!s && labels.length > 0, `size: ${w}mm ${h}mm; margin: 0`, { kind: "label", widthMm: w, heightMm: h });
  if (prods.error) return <p className="p-6 text-bad">{ui.err(prods.error)}</p>;
  if (!prods.data || !s) return <Loading />;
  return (
    <div className="bg-white">
      <Toolbar onPrint={sp2.print} onDialog={sp2.direct ? sp2.dialog : undefined}>
        <span className="text-sm text-muted">{ui.tr(`${labels.length} ملصق سعر · ${w}×${h} ملم`, `${labels.length} price labels · ${w}×${h} mm`)}</span>
      </Toolbar>
      {sp2.panel}
      {labels.length === 0 && <p className="p-6 text-center text-faint">{ui.tr("ما في منتجات", "No products")}</p>}
      <div className="flex flex-col items-center gap-2 print:block print:gap-0">
        {labels.map(({ p, key }) => (
          <LabelBox key={key} w={w} h={h} m={labelMargins(s.printing)}>
            <div className="text-center leading-tight">
              <div className="truncate text-[9pt] font-bold" dir="rtl">
                {p.nameAr}
              </div>
              <div className="truncate text-[7pt]" dir="ltr">
                {p.nameEn}
              </div>
            </div>
            <div className="text-center text-[13pt] font-black leading-none num ltr">{money(p.price, p.currency, "en")}</div>
            <Barcode value={p.code} height={Math.max(12, Math.round(h * 0.4))} />
          </LabelBox>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Client statement                                                    */
/* ------------------------------------------------------------------ */

interface Statement {
  client: { id: string; name: string; contactPerson: string; phone: string; address: string; receiptLanguage: Lang; creditLimitUsd: number };
  from: string;
  to: string;
  openingUsd: number;
  closingUsd: number;
  lines: { id: string; businessDate: string; type: string; amount: number; currency: Currency; amountUsd: number; note: string; balanceUsd: number }[];
  orders: { id: string; number: number; date: string; total: number; currency: Currency; itemsCount: number }[];
  returns: { id: string; number: number; businessDate: string; total: number; currency: Currency }[];
  aging: { overdueDays: number; oldestUnpaidDate: string | null; termsDays: number };
}

const MOVE_LABEL: Record<string, [string, string]> = {
  charge: ["فاتورة على الحساب", "Invoice on account"],
  payment: ["دفعة", "Payment"],
  topup: ["شحن رصيد", "Top-up"],
  refund: ["إلغاء فاتورة", "Invoice cancelled"],
  adjust: ["تعديل", "Adjustment"],
  subscription: ["اشتراك شهري", "Monthly subscription"],
  return: ["مرتجع", "Return"],
  opening: ["رصيد افتتاحي", "Opening balance"],
};

export function PrintStatement() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { s } = useAppSettings();
  const from = sp.get("from") ?? `${today().slice(0, 8)}01`;
  const to = sp.get("to") ?? today();
  const d = useData<Statement>(`/clients/${id}/statement?from=${from}&to=${to}`);
  usePrintOnce(!!d.data, "size: A4; margin: 12mm");
  if (d.error) return <p className="p-6 text-bad">{ui.err(d.error)}</p>;
  if (!d.data) return <Loading />;
  const st = d.data;
  const lang: Lang = st.client.receiptLanguage ?? ui.lang;
  const t = L(lang);
  const bal = (v: number) => (v < -0.009 ? `${usd(-v)} ${t("عليه", "due")}` : v > 0.009 ? `${usd(v)} ${t("له", "credit")}` : usd(0));
  return (
    <div className="bg-white" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar>
        {st.client.phone && (
          <a
            className="btn px-3 py-1.5"
            href={waLink(
              st.client.phone,
              `${pickL(lang)(s?.business ?? { nameAr: "JJ's", nameEn: "JJ's" })} · ${t("كشف حساب", "Statement")} ${st.from} → ${st.to}\n${t("الرصيد", "Balance")}: ${bal(st.closingUsd)}`,
            )}
            target="_blank"
            rel="noreferrer"
          >
            {ui.tr("واتساب", "WhatsApp")}
          </a>
        )}
      </Toolbar>
      <div className="mx-auto max-w-[186mm] p-2 text-[12px] text-black">
        <div className="flex items-start justify-between border-b-2 border-black pb-2">
          <div className="flex items-center gap-3">
            <Logo s={s} className="h-14 w-auto" />
            <div>
              <div className="text-lg font-bold">{s ? pickL(lang)(s.business) : "JJ's"}</div>
              <div>{t("كشف حساب", "Account statement")}</div>
            </div>
          </div>
          <div className="text-end">
            <div className="text-[15px] font-bold">{st.client.name}</div>
            {st.client.phone && (
              <div>
                <span className="ltr">{st.client.phone}</span>
              </div>
            )}
            <div>
              {dateL(lang, st.from)} → {dateL(lang, st.to)}
            </div>
          </div>
        </div>
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className="border-y border-black">
              <th className="py-1 text-start">{t("التاريخ", "Date")}</th>
              <th className="py-1 text-start">{t("البيان", "Details")}</th>
              <th className="py-1 text-end">{t("عليه", "Debit")}</th>
              <th className="py-1 text-end">{t("له", "Credit")}</th>
              <th className="py-1 text-end">{t("الرصيد", "Balance")}</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-gray-300">
              <td className="py-1" colSpan={4}>
                {t("الرصيد الافتتاحي", "Opening balance")}
              </td>
              <td className="py-1 text-end num ltr">{bal(st.openingUsd)}</td>
            </tr>
            {st.lines.map((l) => (
              <tr key={l.id} className="border-b border-gray-300">
                <td className="py-1 whitespace-nowrap">{dateL(lang, l.businessDate)}</td>
                <td className="py-1">
                  {t(...(MOVE_LABEL[l.type] ?? [l.type, l.type]))} {l.note && <span className="text-gray-600">{l.note}</span>}
                </td>
                <td className="py-1 text-end num ltr">{l.amountUsd < 0 ? usd(-l.amountUsd) : ""}</td>
                <td className="py-1 text-end num ltr">{l.amountUsd > 0 ? usd(l.amountUsd) : ""}</td>
                <td className="py-1 text-end num ltr">{bal(l.balanceUsd)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-black font-bold">
              <td className="py-1.5" colSpan={4}>
                {t("الرصيد الختامي", "Closing balance")}
              </td>
              <td className="py-1.5 text-end num ltr">{bal(st.closingUsd)}</td>
            </tr>
          </tbody>
        </table>
        {st.aging.overdueDays > 0 && (
          <p className="mt-2 font-bold">
            {t(
              `متأخر عن الدفع ${st.aging.overdueDays} يوم (مدة السداد ${st.aging.termsDays} يوم).`,
              `Payment is ${st.aging.overdueDays} days late (terms: ${st.aging.termsDays} days).`,
            )}
          </p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <div className="mb-1 font-bold">{t("الفواتير بالفترة", "Invoices in the period")}</div>
            {st.orders.length === 0 ? (
              <div className="text-gray-600">—</div>
            ) : (
              st.orders.map((o) => (
                <div key={o.id} className="flex justify-between border-b border-gray-200 py-0.5">
                  <span>
                    #{o.number} · {dateL(lang, o.date)} · {o.itemsCount} {t("قطعة", "pcs")}
                  </span>
                  <span className="num ltr">{money(o.total, o.currency, lang)}</span>
                </div>
              ))
            )}
          </div>
          <div>
            <div className="mb-1 font-bold">{t("المرتجعات بالفترة", "Returns in the period")}</div>
            {st.returns.length === 0 ? (
              <div className="text-gray-600">—</div>
            ) : (
              st.returns.map((r) => (
                <div key={r.id} className="flex justify-between border-b border-gray-200 py-0.5">
                  <span>
                    R{r.number} · {dateL(lang, r.businessDate)}
                  </span>
                  <span className="num ltr">{money(r.total, r.currency, lang)}</span>
                </div>
              ))
            )}
          </div>
        </div>
        <p className="mt-6 text-center text-[11px] text-gray-600">{showsUsd() ? t("المبالغ بالدولار حسب سعر يوم كل عملية.", "Amounts in USD at each day's rate.") : t("المبالغ بالليرة السورية حسب سعر اليوم.", "Amounts in Syrian pounds at today's rate.")}</p>
      </div>
    </div>
  );
}


/* ------------------------------------------------------------------ */
/* Branded page frame (client report, clients sheet)                   */
/* ------------------------------------------------------------------ */

/** A4 page with the shop's logo and name across the top in the brand colour. Save as PDF from the print dialog. */
function BrandedPage({ lang, s, title, right, children }: { lang: Lang; s: AppSettings | null; title: string; right: ReactNode; children: ReactNode }) {
  const t = L(lang);
  return (
    <div className="mx-auto max-w-[186mm] p-2 text-[12px] text-black" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
      <div className="flex items-center justify-between gap-4 rounded-xl px-4 py-3 text-white" style={{ background: "linear-gradient(135deg, rgb(210 86 26), rgb(171 61 12))" }}>
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-white p-1">
            <Logo s={s} className="h-12 w-auto" />
          </div>
          <div>
            <div className="text-lg font-bold">{s ? pickL(lang)(s.business) : "JJ's"}</div>
            <div className="text-[13px] opacity-90">{title}</div>
          </div>
        </div>
        <div className="text-end text-[12px]">{right}</div>
      </div>
      {children}
      <div className="mt-6 flex justify-between border-t border-gray-300 pt-2 text-[10px] text-gray-500">
        <span>{s?.business.phone ? <span className="ltr">{s.business.phone}</span> : null}</span>
        <span>
          {t("طُبع", "Printed")} {dateL(lang, new Date().toISOString(), true)}
        </span>
      </div>
    </div>
  );
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: "bad" | "good" }) {
  return (
    <div className="rounded-lg border border-gray-300 px-3 py-2">
      <div className="text-[11px] text-gray-600">{label}</div>
      <div className={`text-[16px] font-bold num ltr text-start ${tone === "bad" ? "text-[#c0392b]" : tone === "good" ? "text-[#2e7d4f]" : ""}`}>{value}</div>
    </div>
  );
}

const thCls = "py-1.5 px-1 text-start font-semibold";
const headRow = "border-b-2 border-[rgb(210,86,26)] bg-[#fbeee6]";

/* ------------------------------------------------------------------ */
/* Full client report (branded PDF)                                    */
/* ------------------------------------------------------------------ */

interface ClientReport extends Statement {
  orders: (Statement["orders"][number] & { totalUsd: number; paidAmount: number; fxRate: number | null; paymentStatus: string })[];
  products: { nameAr: string; nameEn: string; qty: number; usd: number }[];
  summary: { orders: number; items: number; boughtUsd: number; paidOnSpotUsd: number; paymentsUsd: number; returnsUsd: number; returnedQty: number };
}

/** Everything about one client over a period: what they took, what they paid, what came back, and the balance. */
export function PrintClientReport() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { s } = useAppSettings();
  const from = sp.get("from") ?? `${today().slice(0, 8)}01`;
  const to = sp.get("to") ?? today();
  const d = useData<ClientReport>(`/clients/${id}/statement?from=${from}&to=${to}`);
  usePrintOnce(!!d.data, "size: A4; margin: 10mm");
  if (d.error) return <p className="p-6 text-bad">{ui.err(d.error)}</p>;
  if (!d.data) return <Loading />;
  const r = d.data;
  const lang: Lang = ui.lang;
  const t = L(lang);
  const pk = pickL(lang);
  const owes = r.closingUsd < -0.009;
  const paidOf = (o: ClientReport["orders"][number]) => Math.min(o.totalUsd, o.currency === "USD" ? o.paidAmount : o.fxRate ? o.paidAmount / o.fxRate : 0);
  return (
    <div className="bg-white" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar>
        <span className="text-sm text-muted">{ui.tr("للحفظ PDF: اطبع ← اختر «حفظ كـ PDF»", "To save a PDF: Print → choose “Save as PDF”")}</span>
      </Toolbar>
      <BrandedPage
        lang={lang}
        s={s}
        title={t("تقرير الزبون", "Client report")}
        right={
          <>
            <div className="text-[15px] font-bold">{r.client.name}</div>
            {r.client.phone && <div className="ltr">{r.client.phone}</div>}
            <div>
              {dateL(lang, r.from)} → {dateL(lang, r.to)}
            </div>
          </>
        }
      >
        {(r.client.contactPerson || r.client.address) && (
          <p className="mt-2 text-gray-700">
            {r.client.contactPerson && `${t("المسؤول", "Manager")}: ${r.client.contactPerson}`}
            {r.client.contactPerson && r.client.address && " · "}
            {r.client.address}
          </p>
        )}

        <div className="mt-3 grid grid-cols-4 gap-2">
          <Kpi label={t("الطلبات", "Orders")} value={String(r.summary.orders)} />
          <Kpi label={t("القطع", "Pieces")} value={fq(r.summary.items)} />
          <Kpi label={t("اشترى بقيمة", "Bought for")} value={usd(r.summary.boughtUsd)} />
          <Kpi label={t("دفع", "Paid")} value={usd(r.summary.paidOnSpotUsd + r.summary.paymentsUsd)} tone="good" />
          <Kpi label={t("رجّع", "Returned")} value={`${fq(r.summary.returnedQty)} · ${usd(r.summary.returnsUsd)}`} />
          <Kpi label={r.openingUsd < -0.009 ? t("عليه أول الفترة", "Owed at the start") : t("رصيده أول الفترة", "Balance at the start")} value={usd(Math.abs(r.openingUsd))} />
          <div className="col-span-2">
            <Kpi label={owes ? t("عليه هلق", "Owes now") : t("رصيده هلق", "Balance now")} value={usd(Math.abs(r.closingUsd))} tone={owes ? "bad" : "good"} />
          </div>
        </div>

        <h3 className="mb-1 mt-4 text-[13px] font-bold">{t("شو أخد", "What they took")}</h3>
        <table className="w-full border-collapse">
          <thead>
            <tr className={headRow}>
              <th className={thCls}>{t("المنتج", "Product")}</th>
              <th className={`${thCls} text-end`}>{t("الكمية", "Qty")}</th>
              <th className={`${thCls} text-end`}>{t("القيمة", "Value")}</th>
            </tr>
          </thead>
          <tbody>
            {r.products.length === 0 && (
              <tr>
                <td className="py-1 text-gray-500" colSpan={3}>
                  —
                </td>
              </tr>
            )}
            {r.products.map((p, i) => (
              <tr key={i} className="border-b border-gray-200">
                <td className="px-1 py-1">{pk(p)}</td>
                <td className="px-1 py-1 text-end num">{fq(p.qty)}</td>
                <td className="px-1 py-1 text-end num ltr">{usd(p.usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 className="mb-1 mt-4 text-[13px] font-bold">{t("الفواتير", "Invoices")}</h3>
        <table className="w-full border-collapse">
          <thead>
            <tr className={headRow}>
              <th className={thCls}>#</th>
              <th className={thCls}>{t("التاريخ", "Date")}</th>
              <th className={`${thCls} text-end`}>{t("قطع", "Pcs")}</th>
              <th className={`${thCls} text-end`}>{t("المبلغ", "Amount")}</th>
              <th className={`${thCls} text-end`}>{t("دفع وقتها", "Paid then")}</th>
              <th className={`${thCls} text-end`}>{t("الباقي", "Left")}</th>
            </tr>
          </thead>
          <tbody>
            {r.orders.length === 0 && (
              <tr>
                <td className="py-1 text-gray-500" colSpan={6}>
                  —
                </td>
              </tr>
            )}
            {r.orders.map((o) => (
              <tr key={o.id} className="border-b border-gray-200">
                <td className="px-1 py-1 num">{o.number}</td>
                <td className="px-1 py-1">{dateL(lang, o.date)}</td>
                <td className="px-1 py-1 text-end num">{o.itemsCount}</td>
                <td className="px-1 py-1 text-end num ltr">{money(o.total, o.currency, lang)}</td>
                <td className="px-1 py-1 text-end num ltr">{usd(paidOf(o))}</td>
                <td className="px-1 py-1 text-end num ltr">{o.totalUsd - paidOf(o) > 0.009 ? usd(o.totalUsd - paidOf(o)) : "✓"}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 className="mb-1 mt-4 text-[13px] font-bold">{t("حركة الحساب (دفعات ومرتجعات)", "Account moves (payments and returns)")}</h3>
        <table className="w-full border-collapse">
          <thead>
            <tr className={headRow}>
              <th className={thCls}>{t("التاريخ", "Date")}</th>
              <th className={thCls}>{t("البيان", "Details")}</th>
              <th className={`${thCls} text-end`}>{t("عليه", "Debit")}</th>
              <th className={`${thCls} text-end`}>{t("له", "Credit")}</th>
              <th className={`${thCls} text-end`}>{t("الرصيد", "Balance")}</th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((l) => (
              <tr key={l.id} className="border-b border-gray-200">
                <td className="whitespace-nowrap px-1 py-1">{dateL(lang, l.businessDate)}</td>
                <td className="px-1 py-1">
                  {t(...(MOVE_LABEL[l.type] ?? [l.type, l.type]))} {l.note && <span className="text-gray-600">{l.note}</span>}
                </td>
                <td className="px-1 py-1 text-end num ltr">{l.amountUsd < 0 ? usd(-l.amountUsd) : ""}</td>
                <td className="px-1 py-1 text-end num ltr">{l.amountUsd > 0 ? usd(l.amountUsd) : ""}</td>
                <td className="px-1 py-1 text-end num ltr">{l.balanceUsd < -0.009 ? `${usd(-l.balanceUsd)} ${t("عليه", "due")}` : usd(l.balanceUsd)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-black font-bold">
              <td className="px-1 py-1.5" colSpan={4}>
                {t("الرصيد الختامي", "Closing balance")}
              </td>
              <td className="px-1 py-1.5 text-end num ltr">{owes ? `${usd(-r.closingUsd)} ${t("عليه", "due")}` : usd(r.closingUsd)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-3 text-center text-[11px] text-gray-600">{showsUsd() ? t("المبالغ بالدولار حسب سعر يوم كل عملية.", "Amounts in USD at each day's rate.") : t("المبالغ بالليرة السورية حسب سعر اليوم.", "Amounts in Syrian pounds at today's rate.")}</p>
      </BrandedPage>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Clients sheet: who took what between two moments                    */
/* ------------------------------------------------------------------ */

interface ClientsSheet {
  from: string;
  to: string;
  rate: number | null;
  rows: { clientId: string | null; name: string | null; orders: number; items: number; products: { nameAr: string; nameEn: string; qty: number }[]; totalUsd: number; paidUsd: number; leftUsd: number }[];
  totals: { orders: number; items: number; totalUsd: number; paidUsd: number; leftUsd: number };
}

export function PrintClientsSheet() {
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { s } = useAppSettings();
  const from = sp.get("from") ?? "";
  const to = sp.get("to") ?? "";
  const d = useData<ClientsSheet>(from && to ? `/reports/clients-sheet?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}` : null);
  usePrintOnce(!!d.data, "size: A4; margin: 10mm");
  if (d.error) return <p className="p-6 text-bad">{ui.err(d.error)}</p>;
  if (!d.data) return <Loading />;
  const r = d.data;
  const lang = ui.lang;
  const t = L(lang);
  const pk = pickL(lang);
  return (
    <div className="bg-white" dir={lang === "ar" ? "rtl" : "ltr"}>
      <Toolbar />
      <BrandedPage
        lang={lang}
        s={s}
        title={t("كشف الزبائن", "Clients sheet")}
        right={
          <>
            <div>{dateL(lang, r.from, true)}</div>
            <div>→ {dateL(lang, r.to, true)}</div>
          </>
        }
      >
        <table className="mt-3 w-full border-collapse">
          <thead>
            <tr className={headRow}>
              <th className={thCls}>#</th>
              <th className={thCls}>{t("الزبون", "Client")}</th>
              <th className={thCls}>{t("شو أخد", "What they took")}</th>
              <th className={`${thCls} text-end`}>{t("الكمية", "Qty")}</th>
              <th className={`${thCls} text-end`}>{t("المبلغ", "Amount")}</th>
              <th className={`${thCls} text-end`}>{t("دفع", "Paid")}</th>
              <th className={`${thCls} text-end`}>{t("الباقي", "Left")}</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.length === 0 && (
              <tr>
                <td className="py-3 text-center text-gray-500" colSpan={7}>
                  {t("ما في طلبات بهالوقت", "No orders in this time")}
                </td>
              </tr>
            )}
            {r.rows.map((x, i) => (
              <tr key={x.clientId ?? "walkin"} className="border-b border-gray-200 align-top">
                <td className="px-1 py-1.5 num text-gray-500">{i + 1}</td>
                <td className="px-1 py-1.5 font-semibold">{x.name ?? t("زبائن عابرين", "Walk-ins")}</td>
                <td className="px-1 py-1.5 text-[11px]">{x.products.map((p) => `${fq(p.qty)} × ${pk(p)}`).join("، ")}</td>
                <td className="px-1 py-1.5 text-end num">{fq(x.items)}</td>
                <td className="px-1 py-1.5 text-end num ltr">{usd(x.totalUsd)}</td>
                <td className="px-1 py-1.5 text-end num ltr text-[#2e7d4f]">{usd(x.paidUsd)}</td>
                <td className={`px-1 py-1.5 text-end num ltr ${x.leftUsd > 0.009 ? "font-bold text-[#c0392b]" : ""}`}>{x.leftUsd > 0.009 ? usd(x.leftUsd) : "✓"}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-black text-[13px] font-bold">
              <td className="px-1 py-2" colSpan={3}>
                {t("المجموع", "Total")} · {t(`${r.totals.orders} طلب`, `${r.totals.orders} orders`)}
              </td>
              <td className="px-1 py-2 text-end num">{fq(r.totals.items)}</td>
              <td className="px-1 py-2 text-end num ltr">{usd(r.totals.totalUsd)}</td>
              <td className="px-1 py-2 text-end num ltr text-[#2e7d4f]">{usd(r.totals.paidUsd)}</td>
              <td className="px-1 py-2 text-end num ltr text-[#c0392b]">{usd(r.totals.leftUsd)}</td>
            </tr>
          </tfoot>
        </table>
        {r.rate && showsUsd() ? (
          <p className="mt-2 text-[11px] text-gray-600">
            {t("المجموع بالليرة", "Total in SYP")}: <span className="num">{money(r.totals.totalUsd * r.rate, "SYP", lang)}</span>
          </p>
        ) : null}
      </BrandedPage>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Day / period report                                                 */
/* ------------------------------------------------------------------ */

export function PrintReport() {
  const [sp] = useSearchParams();
  const ui = useI18n();
  const { tr, pick, lang } = ui;
  const { s } = useAppSettings();
  const from = sp.get("from") ?? today();
  const to = sp.get("to") ?? from;
  const r = useData<
    PeriodReport & {
      returnsUsd?: number;
      netSalesUsd?: number;
      collectedUsd?: number;
      purchasesUsd?: number;
      withdrawalsUsd?: number;
      internalUse?: { orders: number; items: number; costUsd: number };
      operatingProfitUsd?: number;
      dueExpensesUsd?: number;
      avgRate?: number | null;
    }
  >(`/reports/range?from=${from}&to=${to}`);
  // Reports print like the invoices: on the 80 mm roll by default, A4 only when asked for (?size=a4).
  const a4 = sp.get("size") === "a4";
  const width = s?.printing.receiptWidthMm ?? 80;
  const smart = useSmartPrint(!!r.data && !!s, a4 ? "size: A4; margin: 12mm" : `size: ${width}mm 200mm; margin: 0`, a4 ? null : { kind: "receipt", widthMm: width, heightMm: "auto" });
  if (r.error) return <p className="p-6 text-bad">{ui.err(r.error)}</p>;
  if (!r.data || !s) return <Loading />;
  const d = r.data;
  if (!a4)
    return (
      <div className="bg-white">
        <Toolbar onPrint={smart.print} onDialog={smart.direct ? smart.dialog : undefined}>
          <a className="btn px-3 py-1.5" href={`/print/report?from=${from}&to=${to}&size=a4`}>
            A4
          </a>
        </Toolbar>
        {smart.panel}
        <ReportThermal d={d} from={from} to={to} s={s} width={width} />
      </div>
    );
  const line = (a: string, v: number | undefined, bold = false) =>
    v === undefined ? null : (
      <div className={`flex justify-between border-b border-gray-200 py-0.5 ${bold ? "font-bold" : ""}`}>
        <span>{a}</span>
        <span className="num ltr">{usd(v)}</span>
      </div>
    );
  const methodName = (m: PeriodReport["byMethod"][number]) =>
    m.methodId ? pick({ nameAr: m.nameAr ?? "", nameEn: m.nameEn ?? "" }) : tr("بدون دفع (مجاني / تجربة)", "No payment (free / trial)");
  return (
    <div className="bg-white">
      <Toolbar onPrint={smart.print} />
      <div className="mx-auto max-w-[186mm] p-2 text-[12px] text-black">
        <div className="flex items-start justify-between border-b-2 border-black pb-2">
          <div className="flex items-center gap-3">
            <Logo s={s} className="h-12 w-auto" />
            <div>
              <div className="text-lg font-bold">{s ? pick(s.business) : "JJ's"}</div>
              <div>{from === to ? tr("تقرير اليوم", "Day report") : tr("تقرير الفترة", "Period report")}</div>
            </div>
          </div>
          <div className="text-end font-bold">{from === to ? dateL(lang, from) : `${dateL(lang, from)} → ${dateL(lang, to)}`}</div>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-3 text-center">
          {[
            [tr("الفواتير", "Invoices"), String(d.orders)],
            [tr("القطع", "Items"), String(d.items)],
            [tr("صافي المبيعات", "Net sales"), usd(d.netSalesUsd ?? d.salesUsd)],
            [tr("المقبوض فعلياً", "Collected"), usd(d.collectedUsd ?? 0)],
          ].map(([a, b]) => (
            <div key={a} className="rounded border border-black p-2">
              <div className="text-[11px]">{a}</div>
              <div className="text-[16px] font-bold num ltr">{b}</div>
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <div className="mb-1 font-bold">{tr("المبيعات والأرباح", "Sales & profit")}</div>
            {line(tr("المبيعات", "Sales"), d.salesUsd)}
            {line(tr("المرتجعات", "Returns"), d.returnsUsd)}
            {line(tr("صافي المبيعات", "Net sales"), d.netSalesUsd, true)}
            {line(tr("الخصومات", "Discounts"), d.discountUsd)}
            {line(tr("الضرائب", "Taxes"), d.taxUsd)}
            {line(tr("رسوم التوصيل", "Delivery fees"), d.deliveryUsd)}
            {!d.hiddenCosts && line(tr("تكلفة البضاعة", "Goods cost"), d.costUsd)}
            {!d.hiddenCosts && line(tr("الربح الإجمالي", "Gross profit"), d.grossProfitUsd, true)}
            {line(tr("المصاريف", "Expenses"), d.expensesUsd)}
            {line(tr("الهدر", "Waste"), d.wasteUsd)}
            {!d.hiddenCosts && line(tr("الرواتب", "Salaries"), d.salariesUsd)}
            {!d.hiddenCosts && line(tr("الاستهلاك", "Depreciation"), d.depreciationUsd)}
            {!d.hiddenCosts && line(tr("صافي الربح", "Net profit"), d.netUsd, true)}
          </div>
          <div>
            <div className="mb-1 font-bold">{tr("المال", "Money")}</div>
            {d.byMethod.map((m) => (
              <div key={m.methodId ?? "none"} className="flex justify-between border-b border-gray-200 py-0.5">
                <span>
                  {methodName(m)} ({m.n})
                </span>
                <span className="num ltr">{usd(m.usd)}</span>
              </div>
            ))}
            {line(tr("المشتريات", "Purchases"), d.purchasesUsd)}
            {line(tr("مصاريف مستحقة غير مدفوعة", "Expenses still due"), d.dueExpensesUsd)}
            {!d.hiddenCosts && line(tr("السحوبات الشخصية", "Personal withdrawals"), d.withdrawalsUsd)}
            {!d.hiddenCosts &&
              d.internalUse &&
              line(tr(`استهلاك داخلي وتذوّق (${d.internalUse.items} قطعة)`, `Internal use & tasting (${d.internalUse.items} pcs)`), d.internalUse.costUsd)}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-6">
          <div>
            <div className="mb-1 font-bold">{tr("حسب الصنف", "By product")}</div>
            {d.byProduct.map((p) => (
              <div key={p.productId} className="flex justify-between border-b border-gray-200 py-0.5">
                <span>
                  {pick(p)} × {p.qty}
                </span>
                <span className="num ltr">{usd(p.revenueUsd)}</span>
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1 font-bold">{tr("حسب الزبون", "By client")}</div>
            {d.byClient.slice(0, 20).map((c) => (
              <div key={c.clientId ?? "walk"} className="flex justify-between border-b border-gray-200 py-0.5">
                <span>
                  {c.name ?? tr("زبائن عابرون", "Walk-in")} ({c.orders})
                </span>
                <span className="num ltr">{usd(c.salesUsd)}</span>
              </div>
            ))}
          </div>
        </div>
        {(d.waste.length > 0 || d.expenses.length > 0) && (
          <div className="mt-4 grid grid-cols-2 gap-6">
            <div>
              <div className="mb-1 font-bold">{tr("الهدر", "Waste")}</div>
              {d.waste.map((w) => (
                <div key={w.itemId} className="flex justify-between border-b border-gray-200 py-0.5">
                  <span>
                    {pick(w)} · {fq(w.qty)}
                  </span>
                  <span className="num ltr">{usd(w.usd)}</span>
                </div>
              ))}
            </div>
            <div>
              <div className="mb-1 font-bold">{tr("المصاريف", "Expenses")}</div>
              {d.expenses.map((e) => (
                <div key={e.categoryId ?? "none"} className="flex justify-between border-b border-gray-200 py-0.5">
                  <span>
                    {e.nameAr ? pick({ nameAr: e.nameAr, nameEn: e.nameEn ?? "" }) : tr("بدون فئة", "No category")} ({e.n})
                  </span>
                  <span className="num ltr">{usd(e.usd)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="mt-6 text-center text-[11px] text-gray-600">
          {showsUsd() ? tr("المبالغ بالدولار حسب سعر يوم كل عملية", "Amounts in USD at each day's rate") : tr("المبالغ بالليرة السورية حسب سعر اليوم", "Amounts in Syrian pounds at today's rate")}
          {d.avgRate && showsUsd() ? ` · ${tr("متوسط السعر", "average rate")} ${Math.round(d.avgRate).toLocaleString("en-US")}` : ""}
        </p>
        <div className="mt-6 grid grid-cols-2 gap-10 text-[11px]">
          <div className="border-t border-black pt-1">{tr("أعدّه", "Prepared by")}</div>
          <div className="border-t border-black pt-1">{tr("راجعه", "Checked by")}</div>
        </div>
      </div>
    </div>
  );
}

type RangeReport = PeriodReport & { returnsUsd?: number; netSalesUsd?: number; collectedUsd?: number; purchasesUsd?: number; withdrawalsUsd?: number; dueExpensesUsd?: number; avgRate?: number | null };

/**
 * The day / period report on the 80 mm roll, laid out exactly like the invoice: logo and shop, a number-and-date
 * band, lines of "name … amount" at the invoice's sizes, and the total in the same black-bordered band.
 */
function ReportThermal({ d, from, to, s, width }: { d: RangeReport; from: string; to: string; s: AppSettings; width: number }) {
  const { tr, pick, lang } = useI18n();
  const box = receiptBox(s.printing, width);
  const row = (a: ReactNode, v: number | undefined | string, bold = false) =>
    v === undefined ? null : (
      <div className={`flex items-baseline gap-1.5 py-[1px] ${bold ? "text-[14px] font-bold" : "text-[13px]"}`}>
        <span className="min-w-0 flex-1 leading-tight">{a}</span>
        <span className="num ltr whitespace-nowrap">{typeof v === "string" ? v : usd(v)}</span>
      </div>
    );
  const head = (t: string) => <div className="mt-2 border-b border-dashed border-black pb-0.5 text-[12px] font-black uppercase">{t}</div>;
  const methodName = (m: PeriodReport["byMethod"][number]) => (m.methodId ? pick({ nameAr: m.nameAr ?? "", nameEn: m.nameEn ?? "" }) : tr("بدون دفع", "No payment"));
  return (
    <div id="print-root" className="mx-auto bg-white pb-2 pt-1 leading-snug" style={{ ...RECEIPT_STYLE, width: `${box.content}mm`, transform: box.x ? `translateX(${box.x}mm)` : undefined }}>
      <ReceiptFit width={width} content={box.content}>
        <div className="text-center">
          <Logo s={s} className="mx-auto mb-0.5 h-12 w-auto" style={LOGO_INK} />
          <div className="text-[19px] font-black leading-tight">{pick(s.business)}</div>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between gap-2 border-y-2 border-black py-0.5">
          <span className="text-[15px] font-black">{from === to ? tr("تقرير اليوم", "Day report") : tr("تقرير الفترة", "Period report")}</span>
          <span className="num text-[12px] font-bold">{from === to ? dateL(lang, from) : `${dateL(lang, from)} → ${dateL(lang, to)}`}</span>
        </div>
        <div className="mt-1">
          {row(tr("الفواتير", "Invoices"), String(d.orders))}
          {row(tr("القطع", "Pieces"), String(d.items))}
        </div>

        {head(tr("حسب الصنف", "By product"))}
        {d.byProduct.map((p) => (
          <div key={p.productId} className="flex items-baseline gap-1.5 py-[1px] text-[14px]">
            <span className="num ltr shrink-0 font-bold">{p.qty}×</span>
            <span className="min-w-0 flex-1 font-bold leading-tight">{pick(p)}</span>
            <span className="num ltr whitespace-nowrap">{usd(p.revenueUsd)}</span>
          </div>
        ))}

        <div className="mt-1 border-t border-dashed border-black pt-1">
          {row(tr("المبيعات", "Sales"), d.salesUsd)}
          {(d.returnsUsd ?? 0) > 0 && row(tr("المرتجعات", "Returns"), d.returnsUsd)}
          {d.discountUsd > 0 && row(tr("الخصومات", "Discounts"), d.discountUsd)}
          {d.taxUsd > 0 && row(tr("الضرائب", "Taxes"), d.taxUsd)}
          {d.deliveryUsd > 0 && row(tr("التوصيل", "Delivery"), d.deliveryUsd)}
        </div>
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 border-y-2 border-black py-1">
          <span className="text-[16px] font-black">{tr("صافي المبيعات", "NET SALES")}</span>
          <span className="num ltr whitespace-nowrap text-[21px] font-black">{usd(d.netSalesUsd ?? d.salesUsd)}</span>
        </div>

        {head(tr("المال", "Money"))}
        {d.byMethod.map((m) => (
          <div key={m.methodId ?? "none"}>{row(`${methodName(m)} (${m.n})`, m.usd)}</div>
        ))}
        {row(tr("المقبوض فعلياً", "Collected"), d.collectedUsd, true)}
        {(d.expensesUsd ?? 0) > 0 && row(tr("المصاريف", "Expenses"), d.expensesUsd)}
        {(d.purchasesUsd ?? 0) > 0 && row(tr("المشتريات", "Purchases"), d.purchasesUsd)}
        {(d.dueExpensesUsd ?? 0) > 0 && row(tr("مصاريف مستحقة", "Expenses due"), d.dueExpensesUsd)}
        {!d.hiddenCosts && (d.withdrawalsUsd ?? 0) > 0 && row(tr("السحوبات", "Withdrawals"), d.withdrawalsUsd)}

        {!d.hiddenCosts && (
          <>
            {head(tr("الربح", "Profit"))}
            {row(tr("تكلفة البضاعة", "Goods cost"), d.costUsd)}
            {row(tr("الربح الإجمالي", "Gross profit"), d.grossProfitUsd, true)}
            {row(tr("المصاريف والرواتب والاستهلاك", "Expenses, salaries, depreciation"), (d.expensesUsd ?? 0) + (d.salariesUsd ?? 0) + (d.depreciationUsd ?? 0) + (d.wasteUsd ?? 0))}
            <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 border-y-2 border-black py-1">
              <span className="text-[15px] font-black">{tr("صافي الربح", "NET PROFIT")}</span>
              <span className="num ltr whitespace-nowrap text-[19px] font-black">{usd(d.netUsd)}</span>
            </div>
          </>
        )}

        {d.byClient.length > 0 && (
          <>
            {head(tr("حسب الزبون", "By client"))}
            {d.byClient.slice(0, 15).map((c) => (
              <div key={c.clientId ?? "walk"}>{row(`${c.name ?? tr("زبائن عابرون", "Walk-in")} (${c.orders})`, c.salesUsd)}</div>
            ))}
          </>
        )}
        <div className="mt-2 text-center text-[11px]">
          {showsUsd() ? tr("المبالغ بالدولار", "Amounts in USD") : tr("المبالغ بالليرة السورية حسب سعر اليوم", "Amounts in Syrian pounds at today's rate")}
          {d.avgRate && showsUsd() ? ` · ${tr("السعر", "rate")} ${Math.round(d.avgRate).toLocaleString("en-US")}` : ""}
        </div>
      </ReceiptFit>
    </div>
  );
}

