import { ORDER_QTY_MAX } from "@shared/orderQty";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { DiscountInput, type DiscountMode } from "../../components/DiscountInput";
import { useInbox } from "../../components/Inbox";
import { G } from "../../components/Glyph";
import { Illus } from "../../components/Illus";
import { Empty, Modal, Spinner, TextInput } from "../../components/ui";
import { ApiError, del, post, put } from "../../lib/api";
import { useAppSettings } from "../../lib/appSettings";
import { useAuth } from "../../lib/auth";
import { fromTyped, money, num, toTyped, typedCurrency, usd, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";
import type { Catalog, CatalogProduct, ClientSummary, PaymentMethod } from "../../lib/types";
import { DiscountTag, LineDiscountDialog, type LineDiscount } from "../orders/LineDiscount";
import { AddonsDialog, GiftChip, GiftMissingDialog, keyOf, missingGift, NewClientDialog, samePicks, type Quote } from "../orders/NewOrder";
import { GiftPickerDialog, OfferHints, OffersBox } from "../orders/GiftPicker";
import { isGiftLine, keepValidPicks, type GiftPick } from "../../lib/promos";
import { discountWords } from "../orders/shared";
import { useReceiptPrinter } from "./printer";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

interface Line {
  key: string;
  productId: string;
  qty: number;
  optionIds: string[];
  discount?: LineDiscount | null;
}

/** Everything in the basket. A held order stores exactly this (without the line keys). */
interface Basket {
  clientId: string | null;
  fulfilment: "pickup" | "delivery";
  methodId: string | null;
  discountMode: DiscountMode;
  discountValue: string;
  paidNow: string;
  note: string;
  lines: Line[];
  /** Gift pieces picked for the automatic offers the basket reached (kept when it's put on hold). */
  gifts: GiftPick[];
}
type StoredBasket = Omit<Basket, "lines"> & { lines: Omit<Line, "key">[] };

/** Where the basket came from: selling it also closes that held order / accepts that client request. */
type Source = { kind: "new" } | { kind: "held"; id: string; number: number } | { kind: "request"; id: string; number: number; clientName: string };

interface HeldRow {
  id: string;
  number: number;
  label: string;
  clientId: string | null;
  clientName: string | null;
  userName: string | null;
  itemsCount: number;
  total: number;
  currency: Currency;
  createdAt: string;
  basket: StoredBasket;
}

interface RequestRow {
  id: string;
  number: number;
  status: "pending" | "quoted" | "approved" | "accepted" | "declined" | "cancelled";
  needsPrice: boolean;
  clientId: string;
  clientName: string;
  fulfilment: "pickup" | "delivery";
  paymentChoice: "on_account" | "on_delivery";
  note: string;
  quotedTotal: number;
  currency: Currency;
  itemsCount: number;
  createdAt: string;
  lines: { productId: string; qty: number; nameAr: string; nameEn: string; options: { id: string; nameAr: string; nameEn: string }[] }[];
  /** The gift pieces the client picked on the portal. */
  gifts?: { ruleId: string; productId: string; qty: number; nameAr: string; nameEn: string }[];
  editOf: { id: string; number: number } | null;
}

interface SoldRow {
  id: string;
  number: number;
  clientName: string | null;
  total: number;
  currency: Currency;
  status: "confirmed" | "delivered" | "cancelled";
  paymentStatus: "paid" | "partial" | "credit" | "free" | "salary";
  fulfilment: "pickup" | "delivery";
  source?: string;
  itemsCount: number;
  createdAt: string;
  type: string;
}

const EMPTY: Basket = { clientId: null, fulfilment: "pickup", methodId: null, discountMode: "pct", discountValue: "", paidNow: "", note: "", lines: [], gifts: [] };

const AUTO_PRINT_KEY = "jjs.cashier.autoPrint";
const readAutoPrint = () => {
  try {
    return localStorage.getItem(AUTO_PRINT_KEY) !== "0";
  } catch {
    return true;
  }
};

/** The time, with the day in front when it isn't today (a basket can wait overnight). */
const clock = (iso: string) => {
  const d = new Date(iso);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.getDate()}/${d.getMonth() + 1} ${time}`;
};

/** The order the server gets for a basket: the same shape as the New order page sends. */
function orderPayload(b: Basket | StoredBasket, methods: PaymentMethod[], canDiscount: boolean, currency: Currency, fromPortal = false) {
  const method = methods.find((m) => m.id === b.methodId);
  const paid = method?.kind === "box" && b.clientId && b.paidNow.trim() !== "" && !Number.isNaN(num(b.paidNow)) ? Math.max(0, fromTyped(num(b.paidNow), currency)) : null;
  const d = canDiscount && b.discountValue.trim() !== "" && num(b.discountValue) > 0 ? num(b.discountValue) : 0;
  return {
    clientId: b.clientId,
    type: "normal" as const,
    fulfilment: b.fulfilment,
    // "Delivery" here only marks the order: no fee, the driver is picked later on the Deliveries page.
    // A portal order keeps the shop's usual fee (null = the default): the client already saw it in their total.
    deliveryFee: b.fulfilment === "delivery" && !fromPortal ? 0 : null,
    methodId: b.methodId,
    ...(d > 0 ? (b.discountMode === "pct" ? { manualDiscountPct: Math.min(100, d) } : { manualDiscountAmount: fromTyped(d, currency) }) : {}),
    ...(paid !== null ? { paidAmount: paid } : {}),
    note: b.note.trim() || undefined,
    lines: b.lines.map((l) => ({ productId: l.productId, qty: l.qty, optionIds: l.optionIds, ...(canDiscount && l.discount ? { discount: l.discount } : {}) })),
    gifts: b.gifts ?? [],
  };
}

const withKeys = (lines: Omit<Line, "key">[]): Line[] => lines.map((l) => ({ ...l, key: keyOf(l.productId, l.optionIds) }));
const stored = (b: Basket): StoredBasket => ({ ...b, lines: b.lines.map(({ key: _key, ...l }) => l) });

/** Fills the screen height under the header on a computer, so products, orders and basket each scroll on their own. */
function useFillHeight(lang: string) {
  const node = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState<number | null>(null);
  const calc = useCallback(() => {
    const el = node.current;
    if (!el || window.innerWidth < 1024) return setHeight(null);
    const top = el.getBoundingClientRect().top + window.scrollY;
    setHeight(Math.max(520, Math.floor(window.innerHeight - top - 12)));
  }, []);
  // measured when the grid appears (it waits for the menu to load), on resize, and whenever what sits above it changes size
  const ref = useCallback(
    (el: HTMLDivElement | null) => {
      node.current = el;
      if (el) requestAnimationFrame(calc);
    },
    [calc],
  );
  useLayoutEffect(() => {
    window.addEventListener("resize", calc);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => requestAnimationFrame(calc)) : null;
    const header = document.querySelector("header");
    if (ro && header) ro.observe(header);
    if (ro && node.current?.parentElement) ro.observe(node.current.parentElement);
    return () => {
      window.removeEventListener("resize", calc);
      ro?.disconnect();
    };
  }, [calc]);
  // the side menu jumps sides with the language
  useEffect(() => {
    const f = requestAnimationFrame(calc);
    return () => cancelAnimationFrame(f);
  }, [lang, calc]);
  return [ref, height] as const;
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function Seg({ active, onClick, disabled, children, title }: { active: boolean; onClick: () => void; disabled?: boolean; children: ReactNode; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-[44px] flex-1 rounded-xl border px-2 py-2 text-sm font-semibold transition active:scale-[.97] disabled:opacity-35 ${active ? "border-ink bg-ink text-bg" : "border-line bg-surface hover:border-ink"}`}
    >
      {children}
    </button>
  );
}

function ProductCard({ p, inBasket, hasAddons, onTap }: { p: CatalogProduct; inBasket: number; hasAddons: boolean; onTap: () => void }) {
  const { pick, lang, tr } = useI18n();
  return (
    <button
      type="button"
      onClick={onTap}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-surface text-start transition hover:border-ink hover:shadow-md active:scale-[.97] ${inBasket ? "border-ink ring-1 ring-ink" : "border-line"}`}
    >
      <div className="aspect-[16/10] w-full overflow-hidden bg-sunken">
        {p.photo ? (
          <img src={p.photo} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-105" />
        ) : (
          <div className="grid h-full w-full place-items-center text-3xl font-bold text-faint">{pick(p).slice(0, 1)}</div>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
        <span className="line-clamp-2 font-semibold leading-tight">{pick(p)}</span>
        <span className="num ltr mt-auto text-sm font-bold text-brand">{money(p.price, p.currency, lang)}</span>
        {hasAddons && <span className="text-[11px] text-faint">{tr("+ إضافات", "+ add-ons")}</span>}
      </div>
      {inBasket > 0 && (
        <span className="num absolute end-2 top-2 grid h-8 min-w-8 place-items-center rounded-full bg-ink px-2 text-sm font-bold text-bg shadow">{inBasket}</span>
      )}
    </button>
  );
}

const PAY_LABEL: Record<SoldRow["paymentStatus"], [string, string, string]> = {
  paid: ["مدفوع", "Paid", "bg-good/15 text-good"],
  partial: ["جزئي", "Part paid", "bg-warn/15 text-warn"],
  credit: ["عالحساب", "On credit", "bg-bad/10 text-bad"],
  free: ["مجاني", "Free", "bg-sunken text-muted"],
  salary: ["عالراتب", "Salary", "bg-sunken text-muted"],
};

/* ------------------------------------------------------------------ */
/* Client picker                                                       */
/* ------------------------------------------------------------------ */

function ClientPicker({ clients, current, onPick, onClose, onNew }: { clients: ClientSummary[] | null; current: string | null; onPick: (id: string | null) => void; onClose: () => void; onNew?: () => void }) {
  const { tr } = useI18n();
  const [q, setQ] = useState("");
  const list = (clients ?? []).filter((c) => c.active && (!q.trim() || `${c.name} ${c.contactPerson} ${c.phone}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <Modal title={tr("اختار الزبون", "Choose the client")} onClose={onClose} wide>
      <div className="mb-3 flex gap-2">
        <TextInput type="search" autoFocus placeholder={tr("ابحث بالاسم أو الهاتف", "Search name or phone")} value={q} onChange={(e) => setQ(e.target.value)} />
        {onNew && (
          <button className="btn whitespace-nowrap" onClick={onNew}>
            {tr("+ زبون جديد", "+ New client")}
          </button>
        )}
      </div>
      <button
        onClick={() => onPick(null)}
        className={`mb-2 w-full rounded-xl border p-3 text-start font-semibold hover:border-ink ${current === null ? "border-ink bg-sunken" : "border-line"}`}
      >
        <G n="walk" /> {tr("زبون عابر (بدون حساب)", "Walk-in (no account)")}
      </button>
      {!clients ? (
        <Spinner />
      ) : list.length === 0 ? (
        <Empty text={tr("ما في نتائج", "No match")} />
      ) : (
        <div className="grid max-h-[55vh] gap-2 overflow-auto sm:grid-cols-2">
          {list.map((c) => (
            <button key={c.id} onClick={() => onPick(c.id)} className={`rounded-xl border p-3 text-start hover:border-ink ${current === c.id ? "border-ink bg-sunken" : "border-line"}`}>
              <div className="font-semibold">{c.name}</div>
              <div className="flex flex-wrap gap-x-3 text-xs text-muted">
                {c.phone && <span className="ltr">{c.phone}</span>}
                <span>
                  {c.balanceUsd < -0.009 ? tr("عليه", "Owes") : tr("الرصيد", "Balance")}{" "}
                  <span className={`num ltr ${c.balanceUsd < -0.009 ? "font-semibold text-bad" : ""}`}>{usd(Math.abs(c.balanceUsd))}</span>
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* The page                                                            */
/* ------------------------------------------------------------------ */

export function CashierPage() {
  const { tr, pick, lang, err } = useI18n();
  const { can } = useAuth();
  const { s: settings } = useAppSettings();
  const toast = useToast();
  const { pending } = useInbox();
  const printer = useReceiptPrinter();

  const canDiscount = can("orders", "edit");
  const canRequests = can("orders", "edit");
  const catalog = useData<Catalog>("/menu/catalog");
  const clientsQ = useData<{ rows: ClientSummary[] }>(can("clients", "view") || can("orders", "create") ? "/clients" : null);
  const methodsQ = useData<{ rows: PaymentMethod[] }>("/money/methods");
  const heldQ = useData<{ rows: HeldRow[] }>("/cashier/held");
  const requestsQ = useData<{ rows: RequestRow[] }>(canRequests ? "/requests/orders?status=pending" : null);
  const soldQ = useData<{ rows: SoldRow[] }>(can("orders", "view") ? "/orders" : null);

  const [b, setB] = useState<Basket>(EMPTY);
  const [source, setSource] = useState<Source>({ kind: "new" });
  const [search, setSearch] = useState("");
  const [cat, setCat] = useState("all");
  const [tab, setTab] = useState<"waiting" | "sold">("waiting");
  const [ordersOpen, setOrdersOpen] = useState(true);
  const [addonsFor, setAddonsFor] = useState<CatalogProduct | null>(null);
  const [discountFor, setDiscountFor] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [newClient, setNewClient] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const [holdAsk, setHoldAsk] = useState<string | null>(null);
  const [replaceAsk, setReplaceAsk] = useState<(() => void) | null>(null);
  const [removeAsk, setRemoveAsk] = useState<HeldRow | null>(null);
  const [giftAsk, setGiftAsk] = useState(false);
  /** The gift offer whose picker is open from the "you didn't pick the gift" question. */
  const [giftFor, setGiftFor] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteErr, setQuoteErr] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<{ id: string; number: number; total: number; currency: Currency } | null>(null);
  const [autoPrint, setAutoPrint] = useState(readAutoPrint);
  /** What a walk-in customer handed over in cash: only for working out the change, never saved. */
  const [received, setReceived] = useState("");
  /** The basket line just added to: scrolled into view and lit up for a moment. */
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [fillRef, fillHeight] = useFillHeight(lang);

  const products = useMemo(() => (catalog.data?.products ?? []).filter((p) => p.active), [catalog.data]);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const optionById = useMemo(() => new Map((catalog.data?.groups ?? []).flatMap((g) => g.options.map((o) => [o.id, o] as const))), [catalog.data]);
  const groupsFor = useCallback((p: CatalogProduct) => (catalog.data?.groups ?? []).filter((g) => p.groupIds.includes(g.id) && g.options.some((o) => o.active)), [catalog.data]);
  const methods = useMemo(() => (methodsQ.data?.rows ?? []).filter((m) => m.active && m.kind !== "salary"), [methodsQ.data]);
  const client = clientsQ.data?.rows.find((c) => c.id === b.clientId) ?? null;
  const method = methods.find((m) => m.id === b.methodId);
  const cur: Currency = quote?.currency ?? settings?.defaultCurrency ?? "USD";
  const count = b.lines.reduce((s, l) => s + l.qty, 0);

  const reloadLists = useCallback(() => {
    void heldQ.reload();
    void requestsQ.reload();
    void soldQ.reload();
  }, [heldQ.reload, requestsQ.reload, soldQ.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  // fresh lists every 30 s, and right away when a client sends a new request
  useEffect(() => {
    const t = setInterval(reloadLists, 30_000);
    return () => clearInterval(t);
  }, [reloadLists]);
  useEffect(() => {
    void requestsQ.reload();
  }, [pending.orders]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- a valid payment method: cash by default, credit only with a client ----- */
  useEffect(() => {
    if (!methods.length) return;
    const ok = (m: PaymentMethod) => m.kind !== "credit" || !!b.clientId;
    if (method && ok(method)) return;
    const def = methods.find((m) => m.systemKey === "cash") ?? methods.find((m) => m.kind === "box");
    setB((x) => ({ ...x, methodId: def?.id ?? null }));
  }, [methods, method, b.clientId]);

  /* ----- live price from the server (the same pricing as every order) ----- */
  const payload = useMemo(() => orderPayload(b, methods, canDiscount, cur, source.kind === "request"), [b, methods, canDiscount, cur, source.kind]);
  const quoteSeq = useRef(0);
  useEffect(() => {
    if (!b.lines.length) {
      quoteSeq.current++;
      setQuote(null);
      setQuoteErr("");
      setQuoting(false);
      setB((x) => (x.gifts.length ? { ...x, gifts: [] } : x));
      return;
    }
    const ask = ++quoteSeq.current;
    setQuoting(true);
    const t = setTimeout(async () => {
      try {
        const q = await post<Quote>("/orders/quote", payload);
        if (ask !== quoteSeq.current) return;
        setQuote(q.empty ? null : q);
        setQuoteErr("");
        // picks for offers the basket no longer reaches go away (only when something changed: no quote loop)
        if (!q.empty)
          setB((x) => {
            const kept = keepValidPicks(x.gifts, q.promos?.applied ?? []);
            return samePicks(x.gifts, kept) ? x : { ...x, gifts: kept };
          });
      } catch (e) {
        if (ask !== quoteSeq.current) return;
        setQuoteErr(err(e));
      } finally {
        if (ask === quoteSeq.current) setQuoting(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [payload, b.lines.length, err]);

  // the line just added comes into view and lights up briefly, even far down a long basket
  useEffect(() => {
    if (!flashKey) return;
    const el = linesRef.current?.querySelector(`[data-key="${CSS.escape(flashKey)}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const t = setTimeout(() => setFlashKey(null), 900);
    return () => clearTimeout(t);
  }, [flashKey, b.lines]);

  /* ----- basket actions ----- */
  const addLine = (productId: string, optionIds: string[], qty = 1) => {
    const key = keyOf(productId, optionIds);
    setB((x) => ({
      ...x,
      lines: x.lines.some((l) => l.key === key) ? x.lines.map((l) => (l.key === key ? { ...l, qty: Math.min(ORDER_QTY_MAX, l.qty + qty) } : l)) : [...x.lines, { key, productId, qty, optionIds }],
    }));
    setFlashKey(key);
  };
  const tapProduct = (p: CatalogProduct) => (groupsFor(p).length ? setAddonsFor(p) : addLine(p.id, []));
  const setQty = (key: string, q: number) => setB((x) => ({ ...x, lines: q <= 0 ? x.lines.filter((l) => l.key !== key) : x.lines.map((l) => (l.key === key ? { ...l, qty: Math.min(ORDER_QTY_MAX, q) } : l)) }));
  const clear = () => {
    // every new basket starts on cash, so a Sham Cash sale never carries over to the next customer by mistake
    setB(EMPTY);
    setSource({ kind: "new" });
    setReceived("");
    setShowDiscount(false);
    setShowNote(false);
  };
  /** Opening something into a basket that already has items asks first. */
  const intoBasket = (open: () => void) => (b.lines.length ? setReplaceAsk(() => open) : open());

  const loadHeld = (h: HeldRow) =>
    intoBasket(() => {
      setB({ ...EMPTY, ...h.basket, lines: withKeys(h.basket.lines), gifts: h.basket.gifts ?? [] });
      setSource({ kind: "held", id: h.id, number: h.number });
      setShowDiscount(!!h.basket.discountValue);
      setShowNote(!!h.basket.note);
    });
  const loadRequest = (r: RequestRow) =>
    intoBasket(() => {
      const credit = methods.find((m) => m.kind === "credit");
      const cash = methods.find((m) => m.systemKey === "cash") ?? methods.find((m) => m.kind === "box");
      const payNote = r.paymentChoice === "on_delivery" ? "الدفع عند الاستلام / Pay on delivery" : "";
      setB({
        ...EMPTY,
        clientId: r.clientId,
        fulfilment: r.fulfilment,
        // on account, or paid to the driver: nothing is taken now (cash only when they pay at the counter)
        methodId: (r.paymentChoice === "on_account" || r.fulfilment === "delivery" ? credit?.id : cash?.id) ?? null,
        note: [payNote, r.note].filter(Boolean).join(" · ").slice(0, 300),
        lines: withKeys(r.lines.map((l) => ({ productId: l.productId, qty: l.qty, optionIds: l.options.map((o) => o.id) }))),
        // the client's own gift picks start as the basket's (sent back on sale, so they aren't lost)
        gifts: (r.gifts ?? []).map((g) => ({ ruleId: g.ruleId, productId: g.productId, qty: g.qty })),
      });
      setSource({ kind: "request", id: r.id, number: r.number, clientName: r.clientName });
      setShowNote(!!r.note || !!payNote);
      setShowDiscount(false);
    });

  /* ----- search: Enter adds the product with that code, or the only match ----- */
  const term = search.trim().toLowerCase();
  const shown = useMemo(
    () => products.filter((p) => (term ? `${p.nameAr} ${p.nameEn} ${p.code}`.toLowerCase().includes(term) : cat === "all" || p.categoryId === cat)),
    [products, term, cat],
  );
  const onSearchEnter = () => {
    if (!term) return;
    const exact = products.find((p) => p.code.toLowerCase() === term);
    const p = exact ?? (shown.length === 1 ? shown[0] : undefined);
    if (!p) return toast(tr("اختار المنتج من القائمة", "Pick the product from the list"), "error");
    tapProduct(p);
    setSearch("");
  };

  /* ----- credit limit (the server refuses a blocked one anyway) ----- */
  const paidPart = method?.kind === "box" && b.clientId && b.paidNow.trim() !== "" && !Number.isNaN(num(b.paidNow)) ? Math.max(0, fromTyped(num(b.paidNow), cur)) : null;
  let creditWarn = "";
  const creditBlocked = !!quote?.client?.creditBlock;
  if (quote?.client && quote.client.creditLimitUsd > 0 && quote.total > 0) {
    // the share of this sale left on the account: all of it on credit, the unpaid part on a part payment
    const unpaidShare = method?.kind === "credit" ? 1 : paidPart !== null ? Math.max(0, quote.total - paidPart) / quote.total : 0;
    const owesAfter = -((quote.client.balanceUsd ?? 0) - quote.totalUsd * unpaidShare);
    if (unpaidShare > 0 && owesAfter > quote.client.creditLimitUsd + 0.001)
      creditWarn = creditBlocked ? tr("هالفاتورة بتتجاوز حد الدين للزبون ورح تنرفض.", "This sale passes the client's credit limit and will be refused.") : tr("تنبيه: هالفاتورة بتتجاوز حد الدين للزبون.", "Warning: this sale passes the client's credit limit.");
  }

  const canSell = !!b.lines.length && !!quote && !quoting && !quoteErr && !busy && !(quote.total > 0 && !b.methodId) && !(creditWarn && creditBlocked);

  /* ----- printing ----- */
  const printOrder = useCallback((id: string) => void printer.print(id), [printer]);

  /* ----- sell ----- */
  const afterSale = (r: { id: string; number: number; total: number; currency: Currency }) => {
    setLast(r);
    toast(tr(`انباعت الفاتورة #${r.number}`, `Sold — invoice #${r.number}`));
    if (autoPrint) printOrder(r.id);
    reloadLists();
  };
  // A ref, not state: a second tap or a held-down F9 arrives before the screen redraws.
  const inFlight = useRef(false);
  const start = (what: string) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(what);
    return true;
  };
  const finish = () => {
    inFlight.current = false;
    setBusy(null);
  };
  /** The answer got lost on the way: the sale may have gone through, so look before selling again. */
  const lostAnswer = (e: unknown) => {
    if (!(e instanceof ApiError) || e.status !== 0) return false;
    toast(tr("انقطع الاتصال. تأكد من «انباعت اليوم» قبل ما تبيع مرة تانية.", "Connection lost. Check “Sold today” before selling again."), "error");
    setTab("sold");
    setOrdersOpen(true);
    reloadLists();
    return true;
  };
  const sell = async (withoutGift = false) => {
    if (!canSell) return;
    // a reached gift nobody picked: ask once (pick it, or sell without it)
    if (!withoutGift && missingGift(quote)) return setGiftAsk(true);
    setGiftAsk(false);
    if (!start("sell")) return;
    try {
      const r = await post<{ id: string; number: number; total: number; currency: Currency }>("/cashier/sell", {
        order: payload,
        heldId: source.kind === "held" ? source.id : null,
        requestId: source.kind === "request" ? source.id : null,
      });
      clear();
      afterSale(r);
      searchRef.current?.focus();
    } catch (e) {
      if (lostAnswer(e)) return;
      toast(err(e), "error");
      if (e instanceof ApiError && (e.code === "held_gone" || e.code === "not_pending")) {
        // someone else already sold it: empty the basket, or the next press would charge it a second time
        clear();
        reloadLists();
      }
    } finally {
      finish();
    }
  };

  /* ----- hold ----- */
  const hold = async (label: string) => {
    if (!b.lines.length || !start("hold")) return;
    try {
      const body = { basket: stored(b), order: payload, label, total: quote?.total ?? 0, currency: quote?.currency ?? cur };
      const r = source.kind === "held" ? await put<{ number: number }>(`/cashier/held/${source.id}`, body) : await post<{ number: number }>("/cashier/held", body);
      toast(tr(`انحفظ بالانتظار #${r.number}`, `Saved as waiting #${r.number}`));
      setHoldAsk(null);
      clear();
      void heldQ.reload();
      setTab("waiting");
      setOrdersOpen(true);
    } catch (e) {
      toast(err(e), "error");
    } finally {
      finish();
    }
  };

  /* ----- one-tap actions on the order cards ----- */
  const quickSellHeld = async (h: HeldRow) => {
    if (!start(`h:${h.id}`)) return;
    try {
      const r = await post<{ id: string; number: number; total: number; currency: Currency }>("/cashier/sell", { order: orderPayload(h.basket, methods, canDiscount, typedCurrency(h.currency)), heldId: h.id });
      if (source.kind === "held" && source.id === h.id) clear();
      afterSale(r);
    } catch (e) {
      if (!lostAnswer(e)) toast(err(e), "error");
      reloadLists();
    } finally {
      finish();
    }
  };
  const quickAcceptRequest = async (r: RequestRow) => {
    if (!start(`r:${r.id}`)) return;
    try {
      const out = await post<{ orderId: string; number: number }>(`/requests/orders/${r.id}/accept`);
      if (source.kind === "request" && source.id === r.id) clear();
      setLast({ id: out.orderId, number: out.number, total: r.quotedTotal, currency: r.currency });
      toast(tr(`انقبل الطلب — فاتورة #${out.number}`, `Accepted — invoice #${out.number}`));
      if (autoPrint) printOrder(out.orderId);
      reloadLists();
    } catch (e) {
      if (!lostAnswer(e)) toast(err(e), "error");
      reloadLists();
    } finally {
      finish();
    }
  };
  const removeHeld = async (h: HeldRow) => {
    setRemoveAsk(null);
    try {
      await del(`/cashier/held/${h.id}`);
      if (source.kind === "held" && source.id === h.id) setSource({ kind: "new" });
      void heldQ.reload();
    } catch (e) {
      toast(err(e), "error");
    }
  };

  /* ----- keys: F2 search, F9 sell ----- */
  const sellRef = useRef(sell);
  sellRef.current = sell;
  const holdKeyRef = useRef(() => {});
  holdKeyRef.current = () => {
    if (!b.lines.length || busy || source.kind === "request") return;
    setHoldAsk(source.kind === "held" ? (heldQ.data?.rows.find((h) => h.id === source.id)?.label ?? "") : "");
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "F4") {
        e.preventDefault();
        if (e.repeat || document.querySelector('[role="dialog"]')) return;
        holdKeyRef.current();
      } else if (e.key === "F9") {
        e.preventDefault();
        // not on key repeat, and not behind an open window
        if (e.repeat || document.querySelector('[role="dialog"]')) return;
        void sellRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!catalog.data || !methodsQ.data) return catalog.error ? <p className="text-bad">{err(catalog.error)}</p> : <Spinner />;

  const held = heldQ.data?.rows ?? [];
  const requests = (requestsQ.data?.rows ?? []).filter((r) => r.status === "pending" || r.status === "approved");
  const sold = (soldQ.data?.rows ?? []).filter((o) => o.type !== "internal");
  const waitingCount = held.length + requests.length;
  const fillStyle = fillHeight ? { height: fillHeight } : undefined;
  const dir = lang === "ar" ? "rtl" : "ltr";

  /* ================================================================ */
  /* left: search · products · orders                                 */
  /* ================================================================ */
  const left = (
    <section dir={dir} className="flex min-h-0 min-w-0 flex-col gap-3" style={fillStyle}>
      {/* search */}
      <div className="shrink-0">
        <form
          className="relative"
          onSubmit={(e) => {
            e.preventDefault();
            onSearchEnter();
          }}
        >
          <span className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-lg text-faint" aria-hidden>
            <G n="search" />
          </span>
          <input
            ref={searchRef}
            data-tour="cashier-search"
            type="search"
            autoFocus
            className="input !min-h-[52px] !rounded-2xl !ps-12 text-lg"
            placeholder={tr("ابحث عن منتج بالاسم أو الكود… (F2)", "Search a product by name or code… (F2)")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && search) {
                e.preventDefault();
                setSearch("");
              }
            }}
          />
        </form>
        {!term && (
          <div className="nav-scroll mt-2 flex gap-1.5 overflow-x-auto pb-1">
            {[{ id: "all", label: tr("الكل", "All") }, ...catalog.data.categories.filter((c) => c.active).map((c) => ({ id: c.id, label: pick(c) }))].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCat(c.id)}
                aria-pressed={cat === c.id}
                className={`shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-sm font-semibold transition ${cat === c.id ? "border-ink bg-ink text-bg" : "border-line bg-surface hover:border-ink"}`}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* products */}
      <div className="min-h-[240px] flex-1 overflow-y-auto rounded-2xl">
        {shown.length === 0 ? (
          <Empty text={term ? tr("ما في منتج بهالاسم", "No product matches") : tr("ما في منتجات بهالقسم", "No products here")} />
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
            {shown.map((p) => (
              <ProductCard
                key={p.id}
                p={p}
                hasAddons={groupsFor(p).length > 0}
                inBasket={b.lines.filter((l) => l.productId === p.id).reduce((s, l) => s + l.qty, 0)}
                onTap={() => {
                  tapProduct(p);
                  if (term) setSearch("");
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* orders */}
      <div className={`flex shrink-0 flex-col rounded-2xl border border-line bg-surface ${ordersOpen ? "max-h-[60vh] lg:h-[36%] lg:max-h-none lg:min-h-[200px]" : ""}`}>
        <div className="flex items-center gap-1 border-b border-line p-1.5">
          {(
            [
              ["waiting", tr("بالانتظار", "Waiting"), waitingCount],
              ["sold", tr("انباعت اليوم", "Sold today"), sold.length],
            ] as const
          ).map(([k, label, n]) => (
            <button
              key={k}
              type="button"
              data-tour={`cashier-${k}`}
              onClick={() => (setTab(k), setOrdersOpen(true))}
              aria-pressed={tab === k && ordersOpen}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === k && ordersOpen ? "bg-sunken text-ink" : "text-muted hover:text-ink"}`}
            >
              {label}
              <span className={`num grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-[11px] font-bold ${k === "waiting" && n > 0 ? "bg-bad text-white" : "bg-sunken text-muted"}`}>{n}</span>
            </button>
          ))}
          <button type="button" className="ms-auto rounded-lg px-2 py-1 text-sm text-muted hover:text-ink max-lg:min-h-[40px]" onClick={() => setOrdersOpen((v) => !v)} aria-expanded={ordersOpen}>
            <G n="arrow-up" className={`text-xs ${ordersOpen ? "rotate-180" : ""}`} /> {ordersOpen ? tr("صغّر", "Hide") : tr("كبّر", "Show")}
          </button>
        </div>
        {ordersOpen && (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {tab === "waiting" ? (
              waitingCount === 0 ? (
                <Empty text={tr("ما في طلبات بالانتظار", "Nothing waiting")} art="done" />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
                  {requests.map((r) => {
                    const loaded = source.kind === "request" && source.id === r.id;
                    const loadable = r.status === "pending" && !r.needsPrice && !r.editOf;
                    const quick = r.status === "approved" || (r.status === "pending" && !r.needsPrice);
                    return (
                      <article key={r.id} className={`flex flex-col gap-1.5 rounded-xl border p-2.5 text-sm ${loaded ? "border-brand ring-1 ring-brand" : "border-line"}`}>
                        <button type="button" disabled={!loadable} onClick={() => loadRequest(r)} className="text-start disabled:cursor-default" title={loadable ? tr("افتحه بالسلة", "Open in the basket") : undefined}>
                          <div className="flex items-center gap-1.5">
                            <span className="chip !bg-brand/15 !text-[11px] !font-bold !text-brand"><G n="globe" /> {tr("بورتال", "Portal")}</span>
                            <span className="truncate font-semibold">{r.clientName}</span>
                            <span className="num ms-auto shrink-0 text-xs text-faint">{clock(r.createdAt)}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            <span>#{r.number}</span>
                            <span>
                              <span className="num">{r.itemsCount}</span> {tr("قطعة", "pcs")}
                            </span>
                            {r.fulfilment === "delivery" && <span><G n="scooter" /> {tr("توصيل", "Delivery")}</span>}
                            {r.editOf && <span className="font-semibold text-warn"><G n="pencil" /> {tr(`تعديل #${r.editOf.number}`, `Change of #${r.editOf.number}`)}</span>}
                            {!r.needsPrice && <span className="num ltr ms-auto font-bold text-ink">{money(r.quotedTotal, r.currency, lang)}</span>}
                          </div>
                          <div className="mt-1 truncate text-xs text-faint">{r.lines.map((l) => `${l.qty}× ${pick(l)}`).join(" · ")}</div>
                        </button>
                        <div className="flex gap-1.5">
                          {r.needsPrice && r.status === "pending" ? (
                            <Link to={`/requests?id=${r.id}`} className="btn flex-1 !py-1.5 text-xs">
                              <G n="coins" /> {tr("بدو أسعار — حطها", "Needs prices — set them")}
                            </Link>
                          ) : (
                            <>
                              {loadable && (
                                <button type="button" className="btn flex-1 !py-1.5 text-xs" onClick={() => loadRequest(r)}>
                                  <G n="redo" /> {tr("افتح بالسلة", "Open in basket")}
                                </button>
                              )}
                              {quick && (
                                <button type="button" className="btn btn-primary flex-1 !border-good !bg-good !py-1.5 text-xs !text-white" disabled={!!busy} onClick={() => void quickAcceptRequest(r)}>
                                  {busy === `r:${r.id}` ? "…" : (
                                    <>
                                      <G n="check" /> {r.editOf ? tr("قبول التعديل", "Accept change") : tr("قبول", "Accept")}
                                      {autoPrint && <> + <G n="printer" /></>}
                                    </>
                                  )}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </article>
                    );
                  })}
                  {held.map((h) => {
                    const loaded = source.kind === "held" && source.id === h.id;
                    return (
                      <article key={h.id} className={`flex flex-col gap-1.5 rounded-xl border p-2.5 text-sm ${loaded ? "border-brand ring-1 ring-brand" : "border-line"}`}>
                        <button type="button" onClick={() => loadHeld(h)} className="text-start" title={tr("افتحه بالسلة", "Open in the basket")}>
                          <div className="flex items-center gap-1.5">
                            <span className="chip !text-[11px] !font-bold"><G n="pause" /> #{h.number}</span>
                            <span className="truncate font-semibold">{h.label || h.clientName || tr("زبون عابر", "Walk-in")}</span>
                            <span className="num ms-auto shrink-0 text-xs text-faint">{clock(h.createdAt)}</span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                            {h.label && h.clientName && <span className="truncate">{h.clientName}</span>}
                            <span>
                              <span className="num">{h.itemsCount}</span> {tr("قطعة", "pcs")}
                            </span>
                            {h.basket.fulfilment === "delivery" && <span><G n="scooter" /> {tr("توصيل", "Delivery")}</span>}
                            {h.userName && <span>· {h.userName}</span>}
                            <span className="num ltr ms-auto font-bold text-ink">{money(h.total, h.currency, lang)}</span>
                          </div>
                          <div className="mt-1 truncate text-xs text-faint">{h.basket.lines.map((l) => `${l.qty}× ${productById.get(l.productId) ? pick(productById.get(l.productId)!) : "?"}`).join(" · ")}</div>
                        </button>
                        <div className="flex gap-1.5">
                          <button type="button" className="btn flex-1 !py-1.5 text-xs" onClick={() => loadHeld(h)}>
                            <G n="redo" /> {tr("افتح بالسلة", "Open in basket")}
                          </button>
                          <button type="button" className="btn btn-primary flex-1 !py-1.5 text-xs" disabled={!!busy} onClick={() => void quickSellHeld(h)}>
                            {busy === `h:${h.id}` ? "…" : (
                              <>
                                {tr("بيع", "Sell")}
                                {autoPrint && <> + <G n="printer" /></>}
                              </>
                            )}
                          </button>
                          <button type="button" className="btn !px-2.5 !py-1.5 text-xs text-bad" title={tr("احذف", "Remove")} aria-label={tr("احذف", "Remove")} onClick={() => setRemoveAsk(h)}>
                            <G n="x" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )
            ) : sold.length === 0 ? (
              <Empty text={tr("ما في مبيعات اليوم بعد", "No sales yet today")} />
            ) : (
              <>
              {(() => {
                const live = sold.filter((o) => o.status !== "cancelled");
                const sums = new Map<Currency, number>();
                for (const o of live) sums.set(o.currency, (sums.get(o.currency) ?? 0) + o.total);
                return (
                  <div className="mb-1 flex flex-wrap items-baseline gap-x-3 rounded-lg bg-sunken px-3 py-2 text-sm">
                    <span className="text-muted">
                      <span className="num font-bold text-ink">{live.length}</span> {tr("فاتورة اليوم", "invoices today")}
                    </span>
                    <span className="ms-auto flex flex-wrap gap-x-3">
                      {[...sums].map(([c, v]) => (
                        <span key={c} className="num ltr text-base font-extrabold">
                          {money(v, c, lang)}
                        </span>
                      ))}
                    </span>
                  </div>
                );
              })()}
              <ul className="divide-y divide-line">
                {sold.map((o) => {
                  const [ar, en, cls] = PAY_LABEL[o.paymentStatus];
                  return (
                    <li key={o.id} className={`flex items-center gap-2 py-2 text-sm ${o.status === "cancelled" ? "opacity-50" : ""}`}>
                      <span className="num w-14 shrink-0 font-bold">#{o.number}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {o.source === "portal" && <><G n="globe" className="text-faint" /> </>}
                        {o.fulfilment === "delivery" && <><G n="scooter" className="text-faint" /> </>}
                        {o.clientName ?? tr("زبون عابر", "Walk-in")}
                        <span className="num ms-2 text-xs text-faint">{clock(o.createdAt)}</span>
                      </span>
                      {o.status === "cancelled" ? (
                        <span className="chip !text-[11px]">{tr("ملغى", "Cancelled")}</span>
                      ) : (
                        <span className={`chip !text-[11px] !font-bold ${cls}`}>{lang === "ar" ? ar : en}</span>
                      )}
                      <span className="num ltr w-28 text-end font-semibold">{money(o.total, o.currency, lang)}</span>
                      <button type="button" className="btn !px-2.5 !py-1 text-xs" disabled={o.status === "cancelled"} onClick={() => printOrder(o.id)} title={tr("اطبع مرة تانية", "Print again")} aria-label={tr("اطبع مرة تانية", "Print again")}>
                        <G n="printer" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );

  /* ================================================================ */
  /* right: the basket                                                */
  /* ================================================================ */
  const fromRequest = source.kind === "request";
  const fmtCur = (n: number) => money(n, cur, lang);
  const giftLines = (quote?.lines ?? []).filter(isGiftLine);
  const right = (
    <aside dir={dir} className="flex min-h-0 min-w-0 flex-col rounded-2xl border border-line bg-surface shadow-sm" style={fillStyle}>
      {/* header */}
      <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
        <h2 data-tour="cashier-basket" className="text-lg font-bold"><G n="basket" className="text-brand" /> {tr("السلة", "Basket")}</h2>
        {count > 0 && (
          <span className="num rounded-full bg-ink px-2 py-0.5 text-xs font-bold text-bg">
            {count} {tr("قطعة", "pcs")}
          </span>
        )}
        {b.lines.length > 0 && (
          <button type="button" className="ms-auto rounded-lg px-2 py-1 text-sm text-muted hover:text-bad max-lg:min-h-[40px]" onClick={clear}>
            {tr("فضّي", "Clear")}
          </button>
        )}
      </div>

      {source.kind !== "new" && (
        <div className="flex items-center gap-2 border-b border-line bg-brand/10 px-3 py-2 text-sm">
          <span className="font-semibold">
            <G n={source.kind === "held" ? "pause" : "globe"} />{" "}
            {source.kind === "held" ? tr(`طلب بالانتظار #${source.number}`, `Waiting order #${source.number}`) : tr(`طلب بورتال #${source.number} · ${source.clientName}`, `Portal request #${source.number} · ${source.clientName}`)}
          </span>
          <button type="button" className="ms-auto text-xs text-muted underline hover:text-ink" onClick={clear}>
            {tr("سكّر", "Close")}
          </button>
        </div>
      )}

      {last && b.lines.length === 0 && (
        <div className="flex items-center gap-2 border-b border-line bg-good/10 px-3 py-2 text-sm">
          <span className="font-semibold text-good"><G n="check" /> {tr(`آخر فاتورة #${last.number}`, `Last invoice #${last.number}`)}</span>
          <span className="num ltr">{money(last.total, last.currency, lang)}</span>
          <button type="button" className="btn ms-auto !px-2.5 !py-1 text-xs" onClick={() => printOrder(last.id)}>
            <G n="printer" /> {tr("اطبع مرة تانية", "Print again")}
          </button>
        </div>
      )}

      {/* lines */}
      <div ref={linesRef} className="min-h-[140px] flex-1 overflow-y-auto px-3">
        {b.lines.length === 0 ? (
          <div className="grid h-full place-items-center py-8 text-center text-muted">
            <div>
              <Illus name="basket" className="mb-2 h-20 w-24" />
              {tr("اضغط على المنتجات لتنضاف هون", "Tap products to add them here")}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {b.lines.map((l, i) => {
              const p = productById.get(l.productId);
              const ql = quote?.lines[i];
              return (
                <li key={l.key} data-key={l.key} className={`-mx-3 px-3 py-2 transition-colors duration-500 ${flashKey === l.key ? "bg-good/15" : ""}`}>
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold leading-tight">{p ? pick(p) : ql ? pick(ql) : "?"}</div>
                      {l.optionIds.length > 0 && (
                        <div className="text-xs text-muted">
                          {l.optionIds
                            .map((id) => optionById.get(id))
                            .filter(Boolean)
                            .map((o) => pick(o!))
                            .join("، ")}
                        </div>
                      )}
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                        {ql && (
                          <span className="num ltr text-faint">
                            {money(ql.unitPrice, cur, lang)} × {ql.qty}
                          </span>
                        )}
                        {ql && ql.freeQty > 0 && <span className="text-good"><G n="gift" /> ×{ql.freeQty}</span>}
                        {l.discount && canDiscount && <DiscountTag d={l.discount} currency={cur} />}
                      </div>
                    </div>
                    <span className="num ltr shrink-0 text-end font-semibold">
                      {ql && ql.discount > 0 ? (
                        <>
                          <s className="block text-xs font-normal text-faint">{money(ql.lineTotal, cur, lang)}</s>
                          <span className="text-good">{money(ql.lineTotal - ql.discount, cur, lang)}</span>
                        </>
                      ) : ql ? (
                        money(ql.lineTotal, cur, lang)
                      ) : (
                        ""
                      )}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <div className="flex items-center overflow-hidden rounded-xl border border-line" dir="ltr">
                      <button type="button" className="grid h-9 w-10 place-items-center text-lg font-bold hover:bg-sunken active:bg-sunken" aria-label={tr("أنقص", "Less")} onClick={() => setQty(l.key, l.qty - 1)}>
                        {l.qty === 1 ? <G n="trash" className="text-base" /> : "−"}
                      </button>
                      <input
                        className="num h-9 w-12 border-x border-line bg-transparent text-center font-bold outline-none"
                        inputMode="numeric"
                        aria-label={tr("الكمية", "Quantity")}
                        value={l.qty}
                        onChange={(e) => {
                          const n = Math.floor(num(e.target.value));
                          if (!Number.isNaN(n) && n >= 1) setQty(l.key, n);
                        }}
                      />
                      <button type="button" className="grid h-9 w-10 place-items-center text-lg font-bold hover:bg-sunken active:bg-sunken" aria-label={tr("زيد", "More")} onClick={() => setQty(l.key, l.qty + 1)}>
                        +
                      </button>
                    </div>
                    {canDiscount && (
                      <button
                        type="button"
                        title={tr("خصم على هالصنف", "Discount this item")}
                        aria-label={tr("خصم على هالصنف", "Discount this item")}
                        disabled={!ql}
                        onClick={() => setDiscountFor(l.key)}
                        className={`grid h-9 w-9 place-items-center rounded-xl border text-base transition active:scale-90 ${l.discount ? "border-good bg-good/15" : "border-line opacity-60 hover:border-brand hover:opacity-100"}`}
                      >
                        <G n="tag" />
                      </button>
                    )}
                    <button type="button" className="ms-auto text-xs text-faint hover:text-bad" onClick={() => setQty(l.key, 0)}>
                      {tr("شيل", "Remove")}
                    </button>
                  </div>
                </li>
              );
            })}
            {giftLines.map((g, i) => (
              <li key={`gift-${i}`} className="-mx-3 bg-good/5 px-3 py-2">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold leading-tight">
                      {pick(g)} <GiftChip />
                    </div>
                    <div className="num ltr mt-0.5 text-xs text-faint">
                      {money(g.unitPrice, cur, lang)} × {g.qty}
                    </div>
                  </div>
                  <span className="num ltr shrink-0 text-end font-semibold">
                    <s className="block text-xs font-normal text-faint">{money(g.lineTotal, cur, lang)}</s>
                    <span className="text-good">{money(0, cur, lang)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* offers the basket is close to */}
      {b.lines.length > 0 && !!quote?.promos?.next.length && (
        <div className="shrink-0 px-3 pb-2">
          <OfferHints next={quote.promos.next} fmt={fmtCur} max={1} />
        </div>
      )}

      {/* choices */}
      <div className="grid shrink-0 gap-2 border-t border-line px-3 py-2.5">
        {/* client */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-tour="cashier-client"
            disabled={fromRequest}
            onClick={() => setPicking(true)}
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-line px-3 py-2 text-start hover:border-ink disabled:hover:border-line"
          >
            <G n={b.clientId ? "user" : "walk"} className="text-muted" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{b.clientId ? (client?.name ?? (fromRequest ? source.clientName : "…")) : tr("زبون عابر", "Walk-in")}</span>
              {quote?.client && quote.client.balanceUsd !== null && (
                <span className="block text-xs text-muted">
                  {quote.client.balanceUsd < -0.009 ? tr("عليه", "Owes") : tr("الرصيد", "Balance")}{" "}
                  <span className={`num ltr ${quote.client.balanceUsd < -0.009 ? "text-bad" : ""}`}>{usd(Math.abs(quote.client.balanceUsd))}</span>
                  {quote.client.creditLimitUsd > 0 && (
                    <>
                      {" "}
                      · {tr("الحد", "limit")} <span className="num ltr">{usd(quote.client.creditLimitUsd)}</span>
                    </>
                  )}
                </span>
              )}
            </span>
            {!fromRequest && <span className="text-xs text-muted">{tr("تغيير", "Change")}</span>}
          </button>
          {b.clientId && !fromRequest && (
            <button type="button" className="btn !px-3" aria-label={tr("رجّعه زبون عابر", "Back to walk-in")} onClick={() => setB((x) => ({ ...x, clientId: null, paidNow: "" }))}>
              <G n="x" />
            </button>
          )}
        </div>

        {/* pickup / delivery */}
        <div className="flex gap-1.5">
          <Seg active={b.fulfilment === "pickup"} onClick={() => setB((x) => ({ ...x, fulfilment: "pickup" }))}>
            <G n="store" /> {tr("استلام", "Pickup")}
          </Seg>
          <Seg active={b.fulfilment === "delivery"} onClick={() => setB((x) => ({ ...x, fulfilment: "delivery" }))}>
            <G n="scooter" /> {tr("توصيل", "Delivery")}
          </Seg>
        </div>

        {/* payment */}
        <div className="flex gap-1.5" data-tour="cashier-pay">
          {methods.map((m) => (
            <Seg
              key={m.id}
              active={b.methodId === m.id}
              disabled={m.kind === "credit" && !b.clientId}
              title={m.kind === "credit" && !b.clientId ? tr("عالحساب بس لزبون مسجّل", "On credit needs an account client") : undefined}
              onClick={() => setB((x) => ({ ...x, methodId: m.id, paidNow: m.kind === "credit" ? "" : x.paidNow }))}
            >
              <G n={m.kind === "credit" ? "book" : m.systemKey === "cash" ? "cash" : "mobile"} />{" "}
              {pick(m)}
            </Seg>
          ))}
        </div>
        {method?.kind === "box" && b.clientId && quote && quote.total > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor="paidnow" className="shrink-0 text-muted">
              {tr("دفع هلق", "Paid now")}
            </label>
            <TextInput
              id="paidnow"
              inputMode="decimal"
              dir="ltr"
              className="num !min-h-[38px] !py-1.5"
              placeholder={`${tr("الكل", "All")} · ${toTyped(quote.total, cur).toLocaleString("en-US")}`}
              value={b.paidNow}
              onChange={(e) => setB((x) => ({ ...x, paidNow: e.target.value }))}
            />
            {paidPart !== null && quote.total - paidPart >= 0.005 && (
              <span className="shrink-0 text-xs font-semibold">
                {tr("الباقي عالحساب", "Rest on account")} <span className="num ltr">{money(quote.total - paidPart, cur, lang)}</span>
              </span>
            )}
          </div>
        )}
        {method?.systemKey === "cash" && !b.clientId && quote && quote.total > 0 && (
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor="received" className="shrink-0 text-muted">
              <G n="cash" /> {tr("استلمت", "Received")}
            </label>
            <TextInput
              id="received"
              inputMode="decimal"
              dir="ltr"
              className="num !min-h-[38px] !py-1.5"
              placeholder={toTyped(quote.total, cur).toLocaleString("en-US")}
              value={received}
              onChange={(e) => setReceived(e.target.value)}
            />
            {(() => {
              if (received.trim() === "" || Number.isNaN(num(received))) return null;
              const diff = fromTyped(num(received), cur) - quote.total;
              const short = diff < -(cur === "SYP" ? 0.5 : 0.005);
              return (
                <span className={`shrink-0 text-end leading-tight ${short ? "text-bad" : "text-good"}`}>
                  <span className="block text-[11px] font-semibold">{short ? tr("ناقص", "Short") : tr("رجّع للزبون", "Change")}</span>
                  <span className="num ltr text-lg font-extrabold">{money(short ? -diff : Math.max(0, diff), cur, lang)}</span>
                </span>
              );
            })()}
          </div>
        )}
        {creditWarn && <p className="text-sm font-semibold text-bad">{creditWarn}</p>}

        {/* discount + note */}
        <div className="flex flex-wrap items-center gap-1.5" data-tour="cashier-discount">
          {canDiscount &&
            [5, 10, 15, 20].map((p) => {
              const on = b.discountMode === "pct" && b.discountValue !== "" && num(b.discountValue) === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => setB((x) => ({ ...x, discountMode: "pct", discountValue: on ? "" : String(p) }))}
                  className={`num rounded-full border px-3 py-1 text-sm font-bold max-lg:min-h-[40px] transition active:scale-95 ${on ? "border-brand bg-brand text-bg" : "border-line hover:border-brand hover:text-brand"}`}
                >
                  {p}%
                </button>
              );
            })}
          {canDiscount && (
            <button type="button" className={`rounded-full border px-3 py-1 text-sm max-lg:min-h-[40px] ${showDiscount ? "border-ink" : "border-line text-muted hover:text-ink"}`} onClick={() => setShowDiscount((v) => !v)}>
              <G n="percent" /> {tr("خصم", "Discount")}…
            </button>
          )}
          <button type="button" className={`rounded-full border px-3 py-1 text-sm max-lg:min-h-[40px] ${showNote || b.note ? "border-ink" : "border-line text-muted hover:text-ink"}`} onClick={() => setShowNote((v) => !v)}>
            <G n="note" /> {tr("ملاحظة", "Note")}
          </button>
        </div>
        {canDiscount && showDiscount && (
          <div className="grid gap-1">
            <DiscountInput
              id="cashier-discount"
              mode={b.discountMode}
              value={b.discountValue}
              currencies={[typedCurrency(cur)]}
              base={quote ? toTyped(Math.max(0, quote.subtotal - quote.lineDiscount), cur) : undefined}
              baseCurrency={typedCurrency(cur)}
              onChange={(m, v) => setB((x) => ({ ...x, discountMode: m, discountValue: v }))}
            />
            {quote && b.discountValue !== "" && num(b.discountValue) > 0 && !quote.discountReason.split(",").some((x) => x.startsWith("manual:")) && (
              <p className="text-xs font-semibold text-warn">{tr("في خصم تاني أحسن للزبون عم ينطبق بدالو", "Another, better discount for the client applies instead")}</p>
            )}
          </div>
        )}
        {showNote && <TextInput maxLength={300} placeholder={tr("ملاحظة على الفاتورة", "A note on the invoice")} value={b.note} onChange={(e) => setB((x) => ({ ...x, note: e.target.value }))} />}
      </div>

      {/* totals */}
      <div className="shrink-0 border-t border-line bg-sunken/50 px-3 py-2.5">
        {!!quote?.promos?.applied.length && (
          <div className="mb-2">
            <OffersBox applied={quote.promos.applied} picks={b.gifts} onPicks={(gifts) => setB((x) => ({ ...x, gifts }))} fmt={fmtCur} compact />
          </div>
        )}
        {quote ? (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 text-sm">
            {(quote.discount > 0 || quote.taxTotal > 0 || quote.deliveryFee > 0) && (
              <>
                <dt className="text-muted">{tr("المجموع", "Subtotal")}</dt>
                <dd className="num ltr text-end">{money(quote.subtotal, cur, lang)}</dd>
              </>
            )}
            {quote.lineDiscount > 0 && (
              <>
                <dt className="text-muted"><G n="tag" /> {tr("خصم الأصناف", "Item discounts")}</dt>
                <dd className="num ltr text-end text-good">−{money(quote.lineDiscount, cur, lang)}</dd>
              </>
            )}
            {quote.discount - quote.lineDiscount > 0.0001 && (
              <>
                <dt className="text-muted">{discountWords(quote.discountReason.split(",").filter((x) => x !== "items").join(","), tr) || tr("خصم", "Discount")}</dt>
                <dd className="num ltr text-end text-good">−{money(quote.discount - quote.lineDiscount, cur, lang)}</dd>
              </>
            )}
            {quote.taxes.map((t) => (
              <div key={t.id} className="contents">
                <dt className="text-muted">
                  {pick(t)} {t.kind === "percent" && `${t.value}%`}
                </dt>
                <dd className="num ltr text-end">{money(t.amount, cur, lang)}</dd>
              </div>
            ))}
            {quote.deliveryFee > 0 && (
              <>
                <dt className="text-muted"><G n="scooter" /> {tr("أجرة التوصيل", "Delivery fee")}</dt>
                <dd className="num ltr text-end">{money(quote.deliveryFee, cur, lang)}</dd>
              </>
            )}
            <dt className="mt-1 text-xl font-bold">{tr("الإجمالي", "Total")}</dt>
            <dd className={`num ltr mt-1 text-end text-2xl font-extrabold ${quoting ? "opacity-50" : ""}`}>{money(quote.total, cur, lang)}</dd>
          </dl>
        ) : (
          <div className="flex items-center justify-between">
            <span className="text-xl font-bold">{tr("الإجمالي", "Total")}</span>
            <span className="num ltr text-2xl font-extrabold text-faint">{b.lines.length && quoting ? "…" : money(0, cur, lang)}</span>
          </div>
        )}
        {quoteErr && <p className="mt-1 text-sm font-semibold text-bad">{quoteErr}</p>}
      </div>

      {/* actions */}
      <div className="shrink-0 border-t border-line p-3">
        <div className="flex gap-2">
          <button
            type="button"
            data-tour="cashier-hold"
            className="btn min-h-[60px] px-4 font-bold"
            disabled={!b.lines.length || !!busy || fromRequest}
            title={fromRequest ? tr("طلب البورتال بيضل بالانتظار لحاله", "A portal request already waits on its own") : undefined}
            onClick={() => setHoldAsk(source.kind === "held" ? (held.find((h) => h.id === source.id)?.label ?? "") : "")}
          >
            <G n="pause" /> {tr("انتظار", "Hold")}
            <span className="ms-1.5 text-xs font-normal opacity-60">F4</span>
          </button>
          <button data-tour="cashier-sell" type="button" className="btn btn-primary min-h-[60px] flex-1 text-lg font-extrabold" disabled={!canSell} onClick={() => void sell()}>
            <span className="flex flex-col items-center leading-tight">
              <span>
                {busy === "sell" ? (
                  tr("عم يحفظ…", "Saving…")
                ) : autoPrint ? (
                  <>
                    {tr("بيع وطباعة", "Sell & Print")} <G n="printer" />
                  </>
                ) : (
                  <>
                    {tr("بيع", "Sell")} <G n="check" />
                  </>
                )}
                <span className="ms-2 text-xs font-normal opacity-70">F9</span>
              </span>
              {quote && quote.total > 0 && busy !== "sell" && <span className="num ltr text-sm font-bold opacity-90">{money(quote.total, cur, lang)}</span>}
            </span>
          </button>
        </div>
        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            className="h-4 w-4 accent-ink"
            checked={autoPrint}
            onChange={(e) => {
              setAutoPrint(e.target.checked);
              try {
                localStorage.setItem(AUTO_PRINT_KEY, e.target.checked ? "1" : "0");
              } catch {
                /* storage blocked: lasts until reload */
              }
            }}
          />
          {tr("اطبع الفاتورة تلقائياً بعد البيع", "Print the receipt automatically after each sale")}
        </label>
      </div>
    </aside>
  );

  return (
    <div>
      {/* the basket stays on the right in Arabic too, like the shop's paper layout */}
      <div ref={fillRef} dir="ltr" className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_420px]">
        {left}
        {right}
      </div>

      {printer.dialog}

      {discountFor &&
        (() => {
          const idx = b.lines.findIndex((l) => l.key === discountFor);
          const line = b.lines[idx];
          const ql = quote?.lines[idx];
          const p = line ? productById.get(line.productId) : undefined;
          if (!line || !ql) return null;
          return (
            <LineDiscountDialog
              name={p ? pick(p) : pick(ql)}
              unitPrice={ql.unitPrice}
              qty={ql.qty}
              freeQty={ql.freeQty}
              currency={cur}
              initial={line.discount ?? null}
              onClose={() => setDiscountFor(null)}
              onApply={(d) => {
                setB((x) => ({ ...x, lines: x.lines.map((l) => (l.key === line.key ? { ...l, discount: d } : l)) }));
                setDiscountFor(null);
              }}
            />
          );
        })()}
      {addonsFor && (
        <AddonsDialog
          product={addonsFor}
          groups={groupsFor(addonsFor)}
          onClose={() => setAddonsFor(null)}
          onAdd={(ids, q) => {
            addLine(addonsFor.id, ids, q);
            setAddonsFor(null);
          }}
        />
      )}
      {picking && (
        <ClientPicker
          clients={clientsQ.data?.rows ?? null}
          current={b.clientId}
          onClose={() => setPicking(false)}
          onPick={(id) => {
            setB((x) => ({ ...x, clientId: id, paidNow: "" }));
            setPicking(false);
          }}
          onNew={can("clients", "create") ? () => (setPicking(false), setNewClient(true)) : undefined}
        />
      )}
      {newClient && (
        <NewClientDialog
          onClose={() => setNewClient(false)}
          onCreated={async (c) => {
            setNewClient(false);
            await clientsQ.reload();
            setB((x) => ({ ...x, clientId: c.id }));
            toast(tr("تمت إضافة الزبون", "Client added"));
          }}
        />
      )}
      {giftAsk && (
        <GiftMissingDialog
          onPick={() => {
            setGiftAsk(false);
            setGiftFor(missingGift(quote)?.id ?? null);
          }}
          onSkip={() => void sell(true)}
          onClose={() => setGiftAsk(false)}
        />
      )}
      {giftFor &&
        (() => {
          const offer = quote?.promos?.applied.find((a) => a.id === giftFor);
          return offer ? <GiftPickerDialog offer={offer} picks={b.gifts} onChange={(gifts) => setB((x) => ({ ...x, gifts }))} onClose={() => setGiftFor(null)} fmt={fmtCur} /> : null;
        })()}
      {holdAsk !== null && (
        <Modal
          title={tr("حط الطلب بالانتظار", "Put this order on hold")}
          onClose={() => setHoldAsk(null)}
          footer={
            <>
              <button className="btn" onClick={() => setHoldAsk(null)}>
                {tr("إلغاء", "Cancel")}
              </button>
              <button className="btn btn-primary px-6" disabled={!!busy} onClick={() => void hold(holdAsk)}>
                <G n="pause" /> {tr("احفظ بالانتظار", "Hold it")}
              </button>
            </>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void hold(holdAsk);
            }}
          >
            <label htmlFor="hold-label" className="mb-1 block text-sm text-muted">
              {tr("اسم يميّزه (اختياري)", "A name to spot it (optional)")}
            </label>
            <TextInput id="hold-label" autoFocus maxLength={60} placeholder={client?.name ?? tr("مثلاً: أبو أحمد — طاولة 3", "e.g. Ahmad — table 3")} value={holdAsk} onChange={(e) => setHoldAsk(e.target.value)} />
            <p className="mt-2 text-xs text-faint">
              {tr("ما بينباع شي وما بيطلع شي من المخزن لحد ما تبيعه من «بالانتظار».", "Nothing is sold and no stock moves until you sell it from “Waiting”.")}
            </p>
          </form>
        </Modal>
      )}
      {replaceAsk && (
        <Modal
          title={tr("بالسلة أصناف هلق", "The basket has items")}
          onClose={() => setReplaceAsk(null)}
          footer={
            <>
              <button className="btn" onClick={() => setReplaceAsk(null)}>
                {tr("إلغاء", "Cancel")}
              </button>
              <button
                className="btn btn-primary"
                onClick={() => {
                  replaceAsk();
                  setReplaceAsk(null);
                }}
              >
                {tr("فضّيها وافتح هاد", "Replace with this one")}
              </button>
            </>
          }
        >
          <p className="text-sm text-muted">{tr("إذا بدك تحتفظ بيلي بالسلة، سكّر هالنافذة واضغط «انتظار» أول.", "To keep what's in the basket, close this and press “Hold” first.")}</p>
        </Modal>
      )}
      {removeAsk && (
        <Modal
          title={tr(`حذف الطلب بالانتظار #${removeAsk.number}؟`, `Remove waiting order #${removeAsk.number}?`)}
          onClose={() => setRemoveAsk(null)}
          footer={
            <>
              <button className="btn" onClick={() => setRemoveAsk(null)}>
                {tr("إلغاء", "Cancel")}
              </button>
              <button className="btn btn-primary !border-bad !bg-bad !text-white" onClick={() => void removeHeld(removeAsk)}>
                {tr("احذف", "Remove")}
              </button>
            </>
          }
        >
          <p className="text-sm text-muted">{tr("ما انباع، فما في شي بيرجع للمخزن أو الصندوق.", "It was never sold, so nothing goes back to stock or the cash box.")}</p>
        </Modal>
      )}
    </div>
  );
}
