import { ORDER_QTY_MAX, ORDER_QTY_STEP, toOrderQty } from "@shared/orderQty";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { QtySelect, Spinner } from "../../components/ui";
import { post, put } from "../../lib/api";
import { money, type Currency } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { G, GlyphBadge, type GlyphName } from "../../components/Glyph";
import { Illus } from "../../components/Illus";
import { useToast } from "../../lib/toast";
import { useData } from "../../lib/useData";
import { discountWords } from "../../pages/orders/shared";
import { EditBanner, useEditDraft, useEditTitle } from "../editDraft";
import { Sheet, useMoney } from "../shared";
import { keepValidPicks, type AppliedPromo, type GiftPick, type Promos } from "../../lib/promos";
import { GiftPickerSheet, OfferNudge, PromosBox, type GiftLine, type OfferRow } from "../Offers";

interface MenuOption {
  id: string;
  nameAr: string;
  nameEn: string;
  priceDelta: number;
  currency: Currency;
}
interface MenuGroup {
  id: string;
  nameAr: string;
  nameEn: string;
  minSelect: number;
  maxSelect: number;
  options: MenuOption[];
}
interface MenuProduct {
  id: string;
  categoryId: string;
  nameAr: string;
  nameEn: string;
  allergens: string;
  /** null when the shop prices this client's orders by hand */
  price: number | null;
  currency: Currency;
  special: boolean;
  photo: string;
  groupIds: string[];
}
interface Menu {
  categories: { id: string; nameAr: string; nameEn: string }[];
  products: MenuProduct[];
  groups: MenuGroup[];
  showPrices: boolean;
}
interface Quote {
  currency: Currency;
  lines: { productId: string; nameAr?: string; nameEn?: string; qty: number; freeQty: number; unitPrice: number; listPrice?: number; lineTotal: number; gift?: string | null }[];
  /** Offers the cart reached and the ones close to being reached. */
  promos?: Promos;
  /** Gift picks the server accepted. */
  gifts?: GiftPick[];
  subtotal: number;
  discount: number;
  discountReason?: string;
  volume?: {
    applied: { nameAr: string; nameEn: string; minQty: number; perPiece: number; amount: number } | null;
    next: { nameAr: string; nameEn: string; minQty: number; perPiece: number; missing: number; saving: number } | null;
  };
  discountPct: number;
  freeItems: number;
  taxes: { nameAr: string; nameEn: string; amount: number }[];
  deliveryFee: number;
  total: number;
  itemsCount: number;
}
interface CartLine {
  key: string;
  productId: string;
  optionIds: string[];
  qty: number;
}

const DRAFT_KEY = "jjs.portal.cart";
const readDraft = (): CartLine[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "[]");
    return Array.isArray(v) ? v.map((l: CartLine) => ({ ...l, qty: toOrderQty(l.qty) })) : [];
  } catch {
    return [];
  }
};
const saveDraft = (lines: CartLine[]) => {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(lines));
  } catch {
    /* private mode: the cart just isn't kept */
  }
};
const GIFTS_KEY = "jjs.portal.gifts";
const readGifts = (): GiftPick[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(GIFTS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((g: GiftPick) => g && typeof g.ruleId === "string" && typeof g.productId === "string" && g.qty > 0) : [];
  } catch {
    return [];
  }
};
const saveGifts = (gifts: GiftPick[]) => {
  try {
    sessionStorage.setItem(GIFTS_KEY, JSON.stringify(gifts));
  } catch {
    /* private mode */
  }
};
const samePicks = (a: GiftPick[], b: GiftPick[]) => a.length === b.length && a.every((x, i) => x.ruleId === b[i]?.ruleId && x.productId === b[i]?.productId && x.qty === b[i]?.qty);
const keyOf = (productId: string, optionIds: string[]) => `${productId}|${[...optionIds].sort().join(",")}`;

/** Pick add-ons for one product before it goes in the cart. */
function OptionsSheet({ product, groups, onAdd, onClose }: { product: MenuProduct; groups: MenuGroup[]; onAdd: (optionIds: string[], qty: number) => void; onClose: () => void }) {
  const { tr, pick } = useI18n();
  const m = useMoney();
  const [chosen, setChosen] = useState<string[]>([]);
  const [qty, setQty] = useState(ORDER_QTY_STEP);
  const toggle = (g: MenuGroup, id: string) =>
    setChosen((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      const inGroup = cur.filter((x) => g.options.some((o) => o.id === x));
      if (g.maxSelect === 1) return [...cur.filter((x) => !inGroup.includes(x)), id];
      if (inGroup.length >= g.maxSelect) return cur;
      return [...cur, id];
    });
  const missing = groups.find((g) => chosen.filter((x) => g.options.some((o) => o.id === x)).length < g.minSelect);
  return (
    <Sheet
      title={pick(product)}
      onClose={onClose}
      footer={
        <div className="flex items-center gap-3">
          <QtySelect value={qty} onChange={setQty} className="!w-32 shrink-0" />
          <button className="btn btn-primary flex-1 !py-3" disabled={!!missing} onClick={() => onAdd(chosen, qty)}>
            {missing ? tr(`اختر من «${pick(missing)}»`, `Choose from “${pick(missing)}”`) : tr("أضف إلى السلة", "Add to cart")}
          </button>
        </div>
      }
    >
      {product.photo && <img src={product.photo} alt="" className="mb-4 aspect-[16/9] w-full rounded-2xl object-cover" />}
      <div className="grid gap-5">
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 flex w-full items-center justify-between font-bold">
              {pick(g)}
              <span className="text-xs font-normal text-faint">
                {g.minSelect > 0 ? tr("مطلوب", "Required") : tr("اختياري", "Optional")}
                {g.maxSelect > 1 ? tr(` · حتى ${g.maxSelect}`, ` · up to ${g.maxSelect}`) : ""}
              </span>
            </legend>
            <div className="grid gap-2">
              {g.options.map((o) => {
                const on = chosen.includes(o.id);
                return (
                  <button key={o.id} onClick={() => toggle(g, o.id)} aria-pressed={on} className={`flex items-center justify-between rounded-xl border-2 px-3.5 py-2.5 text-start ${on ? "border-brand bg-brand/10" : "border-line"}`}>
                    <span className="flex items-center gap-2.5">
                      <span className={`grid h-5 w-5 place-items-center ${g.maxSelect === 1 ? "rounded-full" : "rounded-md"} border-2 text-[11px] ${on ? "border-brand bg-brand text-white" : "border-line"}`} aria-hidden>
                        {on ? <G n="check" /> : ""}
                      </span>
                      {pick(o)}
                    </span>
                    {o.priceDelta !== 0 && <span className="text-sm text-muted num ltr">+{m(o.priceDelta, o.currency)}</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
      </div>
    </Sheet>
  );
}

/** For clients the shop prices by hand: what happens after they send their list. */
function PriceSteps() {
  const { tr } = useI18n();
  const steps: { icon: GlyphName; title: string; sub: string }[] = [
    { icon: "note", title: tr("ابعت طلبك", "Send your list"), sub: tr("بدون أسعار، بس الكميات", "Just the items and amounts") },
    { icon: "bell", title: tr("بتوصلك الأسعار", "Get your prices"), sub: tr("إشعار فوري من المحل", "A notification from the shop") },
    { icon: "check", title: tr("وافق ونحنا منجهّز", "Approve and we make it"), sub: tr("ما في شي بينعمل قبل موافقتك", "Nothing is made before you approve") },
  ];
  return (
    <ol className="grid gap-2 rounded-2xl bg-brand/10 p-4">
      {steps.map((st, i) => (
        <li key={i} className="flex items-center gap-3">
          <GlyphBadge n={st.icon} tone={i === 2 ? "good" : "brand"} className="!bg-surface shadow-sm" />
          <span className="min-w-0">
            <span className="block text-sm font-bold">
              <span className="num">{i + 1}.</span> {st.title}
            </span>
            <span className="block text-xs text-muted">{st.sub}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Toggle<K extends string>({ value, onChange, items }: { value: K; onChange: (k: K) => void; items: { key: K; icon: GlyphName; label: string; sub?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((it) => (
        <button key={it.key} onClick={() => onChange(it.key)} aria-pressed={value === it.key} className={`rounded-2xl border-2 p-3 text-start ${value === it.key ? "border-brand bg-brand/10" : "border-line"}`}>
          <div className={`text-xl ${value === it.key ? "text-brand" : "text-muted"}`} aria-hidden>
            <G n={it.icon} />
          </div>
          <div className="mt-1 font-bold leading-tight">{it.label}</div>
          {it.sub && <div className="text-xs text-muted">{it.sub}</div>}
        </button>
      ))}
    </div>
  );
}

export function NewOrderPage() {
  const { tr, pick, err } = useI18n();
  const m = useMoney();
  const toast = useToast();
  const navigate = useNavigate();
  const { data: menu } = useData<Menu>("/portal/menu");
  const [cat, setCat] = useState<string>("all");
  const [search, setSearch] = useState("");
  // ?edit=<requestId>: the cart starts from that request (or its invoice) and is sent as a change.
  const { editId, draft: editDraft } = useEditDraft();
  const editTitle = useEditTitle(editDraft);
  const [cart, setCart] = useState<CartLine[]>(() => (editId ? [] : readDraft()));
  const [picking, setPicking] = useState<MenuProduct | null>(null);
  const [checkout, setCheckout] = useState(false);
  const [fulfilment, setFulfilment] = useState<"pickup" | "delivery">("pickup");
  const [payment, setPayment] = useState<"on_account" | "on_delivery">("on_account");
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<{ id: string; number: number; needsPrice: boolean; editOf?: number | null } | null>(null);
  const showPrices = menu?.showPrices ?? true;
  // Gift pieces the client picked for offers the cart reached.
  const [gifts, setGifts] = useState<GiftPick[]>(() => (editId ? [] : readGifts()));
  const [pickingGift, setPickingGift] = useState<string | null>(null);
  // The offer just reached, celebrated for a few seconds.
  const [won, setWon] = useState<AppliedPromo | null>(null);
  const prevApplied = useRef<string[] | null>(null);
  const { data: offerData } = useData<{ rows: OfferRow[] }>(showPrices ? "/portal/offers" : null);

  useEffect(() => {
    if (!editId) saveDraft(cart);
  }, [cart, editId]);
  useEffect(() => {
    if (!editId) saveGifts(gifts);
  }, [gifts, editId]);
  useEffect(() => {
    if (!won) return;
    const t = setTimeout(() => setWon(null), 4000);
    return () => clearTimeout(t);
  }, [won]);
  useEffect(() => {
    if (!editDraft) return;
    setCart(editDraft.lines.map((l) => ({ key: keyOf(l.productId, l.optionIds), productId: l.productId, optionIds: l.optionIds, qty: l.qty })));
    setFulfilment(editDraft.fulfilment);
    setPayment(editDraft.paymentChoice);
    setNote(editDraft.note);
    setGifts(editDraft.gifts ?? []);
  }, [editDraft]);

  // live price from the server (the client's own prices, discounts, subscription, taxes)
  useEffect(() => {
    if (!cart.length || !showPrices) {
      setQuote(null);
      setQuoteError("");
      if (!cart.length) {
        setGifts((cur) => (cur.length ? [] : cur));
        if (prevApplied.current) prevApplied.current = [];
      }
      return;
    }
    const id = setTimeout(() => {
      post<Quote>("/portal/quote", { fulfilment, gifts, lines: cart.map((l) => ({ productId: l.productId, qty: l.qty, optionIds: l.optionIds })) })
        .then((q) => {
          setQuote(q);
          setQuoteError("");
          const applied = q.promos?.applied ?? [];
          // Picks for offers no longer reached go; unchanged picks keep the same array so nothing re-quotes.
          setGifts((cur) => {
            const next = keepValidPicks(cur, applied);
            return samePicks(cur, next) ? cur : next;
          });
          const before = prevApplied.current;
          if (before) {
            const fresh = applied.find((a) => !before.includes(a.id));
            if (fresh) setWon(fresh);
          }
          prevApplied.current = applied.map((a) => a.id);
        })
        .catch((e) => setQuoteError(err(e)));
    }, 250);
    return () => clearTimeout(id);
  }, [cart, fulfilment, gifts, err, showPrices]);

  const products = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    return menu.products.filter((p) => (cat === "all" || p.categoryId === cat) && (!q || p.nameAr.toLowerCase().includes(q) || p.nameEn.toLowerCase().includes(q)));
  }, [menu, cat, search]);

  if (sent) {
    return (
      <div className="flex flex-col items-center py-10 text-center">
        <div className="portal-pop">
          <Illus name="done" className="h-28 w-32" />
        </div>
        <h1 className="mt-5 text-2xl font-bold">{editId ? tr("وصل تعديلك للمحل!", "Your change reached the shop!") : sent.needsPrice ? tr("وصل طلبك للمحل!", "Your list reached the shop!") : tr("تم إرسال طلبك!", "Order sent!")}</h1>
        <p className="mt-2 max-w-xs text-muted">
          {editId
            ? sent.editOf
              ? tr(`المحل لازم يوافق على تعديل الفاتورة #${sent.editOf}. لحتى يوافق بتضل الفاتورة متل ما هي، ورح يوصلك إشعار.`, `The shop approves your change to invoice #${sent.editOf} first. Until then the invoice stays as it is; you'll get a notification.`)
              : tr(`طلب #${sent.number} رجع للمحل ليوافق عليه من جديد. رح يوصلك إشعار.`, `Order #${sent.number} went back to the shop to approve again. You'll get a notification.`)
            : sent.needsPrice
            ? tr(`المحل عم يجهّز أسعار طلب #${sent.number}. رح يوصلك إشعار لتشوفها وتوافق.`, `The shop is pricing request #${sent.number}. You'll get a notification to see the prices and approve them.`)
            : tr(`طلب #${sent.number} بانتظار موافقة المحل. سنرسل لك إشعاراً فور الرد.`, `Request #${sent.number} is waiting for the shop. You'll get a notification as soon as they answer.`)}
        </p>
        <div className="mt-6 grid w-full max-w-xs gap-2">
          <Link to={`/portal/orders/${sent.id}`} className="btn btn-primary w-full !py-3">
            {tr("تابع الطلب", "Follow the order")}
          </Link>
          <Link to="/portal" className="btn w-full !py-3">
            {tr("الرئيسية", "Home")}
          </Link>
        </div>
      </div>
    );
  }
  if (!menu || (editId && !editDraft)) return <Spinner />;

  const groupsOf = (p: MenuProduct) => menu.groups.filter((g) => p.groupIds.includes(g.id) && g.options.length);
  const qtyOf = (productId: string) => cart.filter((l) => l.productId === productId).reduce((s, l) => s + l.qty, 0);
  const add = (productId: string, optionIds: string[], qty = ORDER_QTY_STEP) =>
    setCart((cur) => {
      const key = keyOf(productId, optionIds);
      const hit = cur.find((l) => l.key === key);
      return hit ? cur.map((l) => (l.key === key ? { ...l, qty: Math.min(ORDER_QTY_MAX, l.qty + qty) } : l)) : [...cur, { key, productId, optionIds, qty }];
    });
  const setQty = (key: string, qty: number) => setCart((cur) => (qty <= 0 ? cur.filter((l) => l.key !== key) : cur.map((l) => (l.key === key ? { ...l, qty } : l))));
  const tapProduct = (p: MenuProduct) => {
    if (groupsOf(p).length) setPicking(p);
    else add(p.id, []);
  };
  const productById = (id: string) => menu.products.find((p) => p.id === id);
  const optionName = (id: string) => {
    for (const g of menu.groups) {
      const o = g.options.find((x) => x.id === id);
      if (o) return pick(o);
    }
    return "";
  };
  const count = cart.reduce((s, l) => s + l.qty, 0);
  const applied = quote?.promos?.applied ?? [];
  const giftToPick = applied.find((a) => a.kind === "gift" && a.giftMode === "client" && a.giftMissing > 0) ?? null;
  const giftLines: GiftLine[] = (quote?.lines ?? []).filter((l) => !!l.gift).map((l) => {
    const p = productById(l.productId);
    return { productId: l.productId, nameAr: l.nameAr ?? p?.nameAr ?? "—", nameEn: l.nameEn ?? p?.nameEn ?? "—", qty: l.qty, lineTotal: l.lineTotal, gift: l.gift };
  });
  const giftValue = giftLines.reduce((s, l) => s + l.lineTotal, 0);
  const giftPieces = giftLines.reduce((s, l) => s + l.qty, 0);
  const promoMoney = applied.filter((a) => a.kind !== "gift" && a.amount > 0);
  // What is left of the discount after gifts and offers: the client's own price, tier, subscription…
  const otherDiscount = quote ? Math.max(0, quote.discount - giftValue - promoMoney.reduce((s, a) => s + a.amount, 0)) : 0;
  const pickerPromo = pickingGift ? applied.find((a) => a.id === pickingGift && a.kind === "gift") : undefined;

  const send = async () => {
    setSending(true);
    try {
      const body = { fulfilment, paymentChoice: payment, note, gifts, lines: cart.map((l) => ({ productId: l.productId, qty: l.qty, optionIds: l.optionIds })) };
      const r = editId ? await put<{ id: string; number: number; needsPrice: boolean; editOf: number | null }>(`/portal/order-requests/${editId}`, body) : await post<{ id: string; number: number; needsPrice: boolean }>("/portal/order-requests", body);
      setCart([]);
      setGifts([]);
      setNote("");
      setCheckout(false);
      setSent(r);
      window.scrollTo({ top: 0 });
    } catch (e) {
      toast(err(e), "error");
    } finally {
      setSending(false);
    }
  };

  return (
    <div>
      <h1 className="mb-3 text-2xl font-bold">{editTitle ?? tr("القائمة", "Menu")}</h1>
      {editDraft && <EditBanner draft={editDraft} />}
      <input className="input mb-3 !rounded-full !py-2.5 !text-base" placeholder={tr("ابحث…", "Search…")} value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {[{ id: "all", nameAr: "الكل", nameEn: "All" }, ...menu.categories].map((c) => (
          <button key={c.id} onClick={() => setCat(c.id)} aria-pressed={cat === c.id} className={`whitespace-nowrap rounded-full px-4 py-2.5 text-sm font-semibold ${cat === c.id ? "bg-ink text-bg" : "bg-surface text-muted ring-1 ring-line"}`}>
            {pick(c)}
          </button>
        ))}
      </div>

      {products.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-line px-4 py-10 text-center text-faint">{tr("لا منتجات هنا", "Nothing here")}</div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {products.map((p) => {
            const q = qtyOf(p.id);
            const simple = !groupsOf(p).length;
            const line = simple ? cart.find((l) => l.key === keyOf(p.id, [])) : undefined;
            return (
              <div key={p.id} className={`flex flex-col overflow-hidden rounded-2xl border bg-surface ${q ? "border-brand ring-1 ring-brand" : "border-line"}`}>
                <button className="relative block aspect-[4/3] w-full bg-sunken" onClick={() => tapProduct(p)} aria-label={pick(p)}>
                  {p.photo ? <img src={p.photo} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="grid h-full place-items-center" aria-hidden><Illus name="food" className="h-16 w-20" /></span>}
                  {q > 0 && <span className="absolute end-2 top-2 grid h-7 min-w-7 place-items-center rounded-full bg-brand px-1.5 text-sm font-bold text-white num">{q}</span>}
                  {p.special && <span className="absolute start-2 top-2 rounded-full bg-good px-2 py-0.5 text-xs font-bold text-white">{tr("سعرك", "Your price")}</span>}
                </button>
                <div className="flex flex-1 flex-col p-3">
                  <div className="line-clamp-2 font-semibold leading-snug">{pick(p)}</div>
                  <div className="mt-auto flex flex-wrap items-center justify-between gap-1 pt-2">
                    {p.price !== null ? <span className="font-bold num ltr">{m(p.price, p.currency)}</span> : <span className="text-xs font-semibold text-faint">{tr("السعر من المحل", "Priced by the shop")}</span>}
                    {line ? (
                      <QtySelect value={line.qty} onChange={(n) => setQty(line.key, n)} removable className="!w-full" />
                    ) : (
                      <button className="grid h-10 w-10 place-items-center rounded-full bg-brand text-lg font-bold text-white active:scale-95" onClick={() => tapProduct(p)} aria-label={tr("أضف", "Add")}>
                        +
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {count > 0 && (
        <div className="fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-20 px-4">
          {showPrices && quote?.promos && (
            <OfferNudge won={won} toPick={giftToPick} next={quote.promos.next[0] ?? null} offers={offerData?.rows ?? []} currency={quote.currency} onPick={setPickingGift} />
          )}
          {showPrices && !quote?.promos && quote?.volume?.next && (
            <div className="portal-pop mx-auto mb-2 w-full max-w-xl rounded-2xl bg-brand px-4 py-2.5 text-center text-sm font-bold text-white shadow-lg">
              <G n="target" /> {tr(`زيد ${quote.volume.next.missing} قطعة وبتاخد حسم ${m(quote.volume.next.perPiece, quote.currency)} على كل قطعة!`, `Add ${quote.volume.next.missing} more and get ${m(quote.volume.next.perPiece, quote.currency)} off every piece!`)}
            </div>
          )}
          <button onClick={() => setCheckout(true)} className="portal-pop mx-auto flex w-full max-w-xl items-center justify-between rounded-2xl bg-ink px-5 py-3.5 text-bg shadow-xl active:scale-[0.99]">
            <span className="flex items-center gap-2 font-bold">
              <span className="grid h-7 min-w-7 place-items-center rounded-full bg-brand px-1.5 text-sm text-white num">{count}</span>
              {tr("عرض السلة", "View cart")}
            </span>
            {showPrices ? <span className="font-bold num ltr">{quote ? m(quote.total, quote.currency) : "…"}</span> : <span className="text-sm font-bold"><G n="coins" /> {tr("اطلب الأسعار", "Ask for prices")}</span>}
          </button>
        </div>
      )}

      {picking && (
        <OptionsSheet
          product={picking}
          groups={groupsOf(picking)}
          onClose={() => setPicking(null)}
          onAdd={(ids, qty) => {
            add(picking.id, ids, qty);
            setPicking(null);
          }}
        />
      )}

      {checkout && (
        <Sheet
          title={tr("سلتك", "Your cart")}
          onClose={() => setCheckout(false)}
          footer={
            <>
            {giftToPick && (
              <div className="mb-2 flex items-center gap-2 rounded-xl bg-warn/10 px-3 py-1 text-sm">
                <G n="gift" className="shrink-0 text-warn" />
                <span className="min-w-0 flex-1 font-semibold">{tr("ما اخترت هديتك لسا", "You haven't picked your gift yet")}</span>
                <button className="min-h-10 shrink-0 px-1 font-bold text-brand-ink" onClick={() => setPickingGift(giftToPick.id)}>
                  {tr("اختار هلق", "Pick now")}
                </button>
              </div>
            )}
            <button className="btn btn-primary w-full !py-3.5 text-base" disabled={sending || !cart.length || (showPrices && (!quote || !!quoteError))} onClick={send}>
              {sending ? (
                "…"
              ) : !showPrices ? (
                <><G n="coins" /> {tr("ابعت واطلب الأسعار", "Send & ask for prices")}</>
              ) : (
                <>
                  {editId ? tr("ابعت التعديل", "Send change") : tr("أرسل الطلب", "Send order")} · <span className="num ltr">{quote ? m(quote.total, quote.currency) : ""}</span>
                </>
              )}
            </button>
            </>
          }
        >
          <div className="grid gap-2">
            {cart.map((l) => {
              const p = productById(l.productId);
              const ql = quote?.lines[cart.indexOf(l)];
              return (
                <div key={l.key} className="flex items-center gap-3 rounded-2xl bg-sunken/60 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{p ? pick(p) : "—"}</div>
                    {l.optionIds.length > 0 && <div className="truncate text-xs text-muted">{l.optionIds.map(optionName).join("، ")}</div>}
                    {ql && (
                      <div className="text-sm text-muted num ltr text-start">
                        {m(ql.lineTotal, quote!.currency)}
                        {ql.freeQty > 0 && <span className="ms-1 text-good">({tr(`${ql.freeQty} مجاناً`, `${ql.freeQty} free`)})</span>}
                      </div>
                    )}
                    {ql && (ql.listPrice ?? 0) > ql.unitPrice + 0.0001 && (
                      <div className="text-xs font-semibold text-good">
                        <G n="tag" /> {tr("سعرك الخاص", "Your special price")}: <s className="num ltr opacity-70">{m(ql.listPrice!, quote!.currency)}</s> → <span className="num ltr">{m(ql.unitPrice, quote!.currency)}</span> ({tr("نزل", "−")}{" "}
                        <span className="num ltr">{m(ql.listPrice! - ql.unitPrice, quote!.currency)}</span> {tr("عالقطعة", "each")})
                      </div>
                    )}
                  </div>
                  <QtySelect value={l.qty} onChange={(n) => setQty(l.key, n)} removable className="!w-32 shrink-0" />
                </div>
              );
            })}
            {giftLines.map((l, i) => {
              const offer = applied.find((a) => a.id === l.gift);
              return (
                <div key={`gift-${i}`} className="flex items-center gap-3 rounded-2xl border border-good/30 bg-good/5 p-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-good/15 text-good" aria-hidden>
                    <G n="gift" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">
                      <span className="num">{l.qty}×</span> {pick(l)}
                    </div>
                    <div className="flex items-center gap-2 text-sm">
                      {l.lineTotal > 0 && <s className="text-faint num ltr">{m(l.lineTotal, quote!.currency)}</s>}
                      <span className="font-bold text-good num ltr">{m(0, quote!.currency)}</span>
                    </div>
                  </div>
                  {offer?.giftMode === "client" ? (
                    <button className="min-h-10 shrink-0 rounded-full bg-good/15 px-3 text-xs font-bold text-good" onClick={() => setPickingGift(offer.id)}>
                      <G n="pencil" /> {tr("هدية", "Gift")}
                    </button>
                  ) : (
                    <span className="shrink-0 rounded-full bg-good/15 px-2.5 py-0.5 text-xs font-bold text-good">{tr("هدية", "Gift")}</span>
                  )}
                </div>
              );
            })}
            {cart.length === 0 && <p className="py-6 text-center text-faint">{tr("السلة فارغة", "The cart is empty")}</p>}
          </div>

          <h3 className="mb-2 mt-5 font-bold">{tr("الاستلام", "How to get it")}</h3>
          <Toggle
            value={fulfilment}
            onChange={setFulfilment}
            items={[
              { key: "pickup", icon: "bag", label: tr("استلام من المحل", "Pick up") },
              { key: "delivery", icon: "scooter", label: tr("توصيل", "Delivery") },
            ]}
          />

          {/* A change of an invoice keeps the way it is paid. */}
          {editDraft?.mode !== "order" && <h3 className="mb-2 mt-5 font-bold">{tr("الدفع", "Payment")}</h3>}
          {editDraft?.mode !== "order" && <Toggle
            value={payment}
            onChange={setPayment}
            items={[
              { key: "on_account", icon: "book", label: tr("على الحساب", "On my account"), sub: tr("يُضاف لرصيدك", "Added to your balance") },
              { key: "on_delivery", icon: "cash", label: tr("عند الاستلام", "Pay on delivery"), sub: tr("ادفع عند الاستلام", "Pay when you receive it") },
            ]}
          />}

          <h3 className="mb-2 mt-5 font-bold">{tr("ملاحظة", "Note")}</h3>
          <textarea className="input min-h-[72px] !text-base" maxLength={250} placeholder={tr("مثلاً: بدون بصل، الساعة 1 ظهراً…", "e.g. no onions, at 1 pm…")} value={note} onChange={(e) => setNote(e.target.value)} />

          {quote?.promos && <PromosBox applied={quote.promos.applied} next={quote.promos.next} giftLines={giftLines} currency={quote.currency} onPick={setPickingGift} />}
          {quote && <Deals quote={quote} discount={quote.promos ? otherDiscount : quote.discount} showVolume={!quote.promos} />}
          {quote && (
            <dl className="mt-5 grid gap-1.5 rounded-2xl bg-sunken/60 p-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">{tr("المجموع", "Subtotal")}</dt>
                <dd className="num ltr">{m(quote.subtotal, quote.currency)}</dd>
              </div>
              {giftValue > 0 && (
                <div className="flex justify-between text-good">
                  <dt>
                    <G n="gift" /> {tr(`هدايا (${giftPieces} قطعة)`, `Gifts (${giftPieces} pieces)`)}
                  </dt>
                  <dd className="num ltr">−{m(giftValue, quote.currency)}</dd>
                </div>
              )}
              {promoMoney.map((a) => (
                <div key={a.id} className="flex justify-between gap-3 text-good">
                  <dt className="min-w-0">
                    <G n="tag" /> {pick(a) || tr("عرض", "Offer")}
                  </dt>
                  <dd className="num ltr">−{m(a.amount, quote.currency)}</dd>
                </div>
              ))}
              {(quote.promos ? otherDiscount : quote.discount) > 0.0001 && (
                <div className="flex justify-between text-good">
                  <dt>
                    {tr("الخصم", "Discount")}
                    {quote.discountReason ? <span className="block text-xs opacity-80">{discountWords(quote.discountReason, tr)}</span> : null}
                  </dt>
                  <dd className="num ltr">−{m(quote.promos ? otherDiscount : quote.discount, quote.currency)}</dd>
                </div>
              )}
              {quote.taxes.map((t) => (
                <div key={t.nameEn} className="flex justify-between">
                  <dt className="text-muted">{pick(t)}</dt>
                  <dd className="num ltr">{m(t.amount, quote.currency)}</dd>
                </div>
              ))}
              {quote.deliveryFee > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted">{tr("التوصيل", "Delivery")}</dt>
                  <dd className="num ltr">{m(quote.deliveryFee, quote.currency)}</dd>
                </div>
              )}
              <div className="mt-1 flex justify-between border-t border-line pt-2 text-base font-bold">
                <dt>{tr("الإجمالي", "Total")}</dt>
                <dd className="num ltr">{m(quote.total, quote.currency)}</dd>
              </div>
            </dl>
          )}
          {quoteError && <p className="mt-3 text-sm text-bad">{quoteError}</p>}
          {showPrices ? (
            <p className="mt-3 text-xs text-faint">{tr("يُرسل الطلب للمحل للموافقة. السعر النهائي يُثبّت عند القبول.", "The order goes to the shop for approval. The final price is set when it's accepted.")}</p>
          ) : (
            <div className="mt-5">
              <PriceSteps />
            </div>
          )}
        </Sheet>
      )}

      {/* after the cart so it sits on top of it */}
      {pickerPromo && quote && (
        <GiftPickerSheet promo={pickerPromo} picks={gifts} currency={quote.currency} onChange={setGifts} onClose={() => setPickingGift(null)} />
      )}
    </div>
  );
}

/** What the shop took off for this client, per piece, and how close the next bulk discount is. */
function Deals({ quote, discount, showVolume }: { quote: Quote; discount: number; showVolume: boolean }) {
  const { tr, pick, lang } = useI18n();
  const m = (v: number) => money(v, quote.currency, lang);
  const pieces = quote.lines.filter((l) => !l.gift).reduce((n, l) => n + l.qty, 0);
  const v = showVolume ? quote.volume : undefined;
  if (discount <= 0.0001 && !v?.next) return null;
  return (
    <div className="mt-5 grid gap-2">
      {discount > 0.0001 && (
        <div className="rounded-2xl border border-good/30 bg-good/10 p-3 text-sm">
          <div className="font-bold text-good"><G n="party" /> {tr("المحل عملك خصم", "The shop gave you a discount")}</div>
          {quote.discountReason && <div className="mt-0.5 text-muted">{discountWords(quote.discountReason, tr)}</div>}
          <div className="mt-1">
            {tr("وفّرت", "You save")} <b className="num ltr">{m(discount)}</b>
            {pieces > 0 && (
              <>
                {" "}
                · {tr("يعني تقريباً", "about")} <b className="num ltr">{m(discount / pieces)}</b> {tr("على كل قطعة", "per piece")}
              </>
            )}
          </div>
          {v?.applied && (
            <div className="mt-1 text-good">
              <G n="check" /> {pick(v.applied)}: <span className="num ltr">−{m(v.applied.perPiece)}</span> {tr("عالقطعة", "each")}
            </div>
          )}
        </div>
      )}
      {v?.next && (
        <div className="rounded-2xl border border-brand/40 bg-brand/10 p-3 text-sm">
          <div className="font-bold"><G n="target" className="text-brand" /> {tr(`باقي ${v.next.missing} قطعة للحسم!`, `${v.next.missing} more pieces to a discount!`)}</div>
          <div className="mt-0.5">
            {tr(
              `إذا وصّيت ${v.next.minQty} قطعة أو أكتر، بتاخد ${m(v.next.perPiece)} حسم على كل قطعة (بتوفّر ${m(v.next.saving)}).`,
              `Order ${v.next.minQty} pieces or more and get ${m(v.next.perPiece)} off every piece (you save ${m(v.next.saving)}).`,
            )}
          </div>
        </div>
      )}
    </div>
  );
}

