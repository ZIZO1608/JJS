import { and, asc, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { formatMoney, type Currency } from "../../shared/money.js";
import { clientAccounts, clients, employees, orderLines, orderReports, orderRequests, orders, paymentMethods, returns, subscriptionPlans, subscriptionRequests } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { assertDayOpen, saleCurrency, localDate, nextNumber, rateFor, roundMoney, type Q } from "../lib/biz.js";
import { getSetting } from "../lib/settings.js";
import { HttpError, newId, notFound, nowIso, parse } from "../lib/util.js";
import { startSubscription, subscriptionStatus } from "./clients.js";
import { notifyClient, notifyStaff } from "./notifications.js";
import { cancelOrder, createOrder, priceOrder, type OrderInput, type OrderOptions, type PricedOrder } from "./orders.js";
import type { GiftInput } from "./promotions.js";

export type RequestLine = { productId: string; qty: number; optionIds: string[] };
type RequestBody = { fulfilment: "pickup" | "delivery"; lines: RequestLine[]; gifts?: GiftInput[] };

/** The gift pieces an order really got from a choice (client or staff picked), to keep with the request. */
const picksOf = (q: Pick<PricedOrder, "promos">): GiftInput[] =>
  q.promos.applied.flatMap((p) => (p.kind === "gift" && p.giftMode !== "fixed" ? p.giftPicked.map((g) => ({ ruleId: p.id, productId: g.productId, qty: g.qty })) : []));
export const giftsOf = (r: { giftsJson: string }): GiftInput[] => {
  try {
    const v = JSON.parse(r.giftsJson);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};
/** What the client sees of an offer: never other rules' settings, just names, amounts and the gift choice. */
const promosOut = (q: PricedOrder) => ({
  applied: q.promos.applied.map((p) => ({ id: p.id, kind: p.kind, nameAr: p.nameAr, nameEn: p.nameEn, amount: p.amount, perPiece: p.perPiece, pct: p.pct, giftQty: p.giftQty, giftMode: p.giftMode, giftChoices: p.giftChoices, giftPicked: p.giftPicked, giftMissing: p.giftMissing })),
  next: q.promos.next,
});

/** The client's view of a price: never cost, never other clients' data. */
export function portalQuote(tx: Q, clientId: string, p: RequestBody) {
  const q = priceOrder(tx, { ...toOrderInput(clientId, p), gifts: p.gifts ?? [] }, localDate(), { source: "portal", giftsByClient: true });
  return {
    currency: q.currency,
    lines: q.lines.map((l) => ({ productId: l.productId, nameAr: l.nameAr, nameEn: l.nameEn, qty: l.qty, freeQty: l.freeQty, options: l.options, unitPrice: l.unitPrice, listPrice: l.listPrice, lineTotal: l.lineTotal, gift: l.discountRule.startsWith("gift:") ? l.discountRule.slice(5) : null })),
    /** What the shop took off for this client: their own price per piece, their tier, and volume rules. */
    discountReason: q.discountReason,
    volume: q.volume,
    promos: promosOut(q),
    gifts: picksOf(q),
    subtotal: q.subtotal,
    discount: q.discount,
    discountPct: q.discountPct,
    freeItems: q.freeItems,
    taxes: q.taxes.map((t) => ({ nameAr: t.nameAr, nameEn: t.nameEn, amount: t.amount })),
    taxTotal: q.taxTotal,
    deliveryFee: q.deliveryFee,
    total: q.total,
    itemsCount: q.itemsCount,
  };
}

const toOrderInput = (clientId: string, p: { fulfilment: "pickup" | "delivery"; lines: RequestLine[]; note?: string }): OrderInput => ({
  clientId,
  type: "normal",
  fulfilment: p.fulfilment,
  lines: p.lines,
  note: p.note,
});

const clientName = (tx: Q, clientId: string) => tx.select({ n: clients.name }).from(clients).where(eq(clients.id, clientId)).get()?.n ?? "";

/** Off when the shop prices this client's orders by hand: the portal then shows no prices at all. */
export const showsPrices = (tx: Q, clientId: string) => accountOf(tx, clientId)?.showPrices !== false;

export function createOrderRequest(tx: Q, clientId: string, p: RequestBody & { paymentChoice: "on_account" | "on_delivery"; note: string }) {
  if (!p.lines.length) throw new HttpError(400, "empty_order", "Add at least one item.");
  // Priced either way: this also checks the products and add-ons are still available.
  const q = portalQuote(tx, clientId, p);
  const needsPrice = !showsPrices(tx, clientId);
  const id = newId();
  const number = nextNumber(tx, orderRequests, orderRequests.number);
  tx.insert(orderRequests)
    .values({ id, number, clientId, fulfilment: p.fulfilment, paymentChoice: p.paymentChoice, note: p.note, linesJson: JSON.stringify(p.lines), giftsJson: JSON.stringify(q.gifts), quotedTotal: needsPrice ? 0 : q.total, currency: q.currency, itemsCount: q.itemsCount, needsPrice })
    .run();
  const name = clientName(tx, clientId);
  notifyStaff(
    tx,
    needsPrice
      ? {
          kind: "price_request",
          titleAr: `💰 ${name} بدو أسعار`,
          titleEn: `💰 ${name} is asking for prices`,
          bodyAr: `طلب #${number} · ${q.itemsCount} قطعة · حط الأسعار وابعتها`,
          bodyEn: `Request #${number} · ${q.itemsCount} items · set the prices and send them`,
          link: `/requests?id=${id}`,
          refId: id,
        }
      : {
          kind: "order_request",
          titleAr: `طلب جديد من ${name}`,
          titleEn: `New order from ${name}`,
          bodyAr: `طلب #${number} · ${q.itemsCount} قطعة · ${formatMoney(q.total, q.currency, "ar")}`,
          bodyEn: `Request #${number} · ${q.itemsCount} items · ${formatMoney(q.total, q.currency, "en")}`,
          link: `/requests?id=${id}`,
          refId: id,
        },
  );
  return { id, number, needsPrice, quote: needsPrice ? null : q };
}

type RequestRow = typeof orderRequests.$inferSelect;
const requestRow = (tx: Q, id: string): RequestRow => {
  const r = tx.select().from(orderRequests).where(and(eq(orderRequests.id, id), isNull(orderRequests.deletedAt))).get();
  if (!r) throw notFound("request");
  return r;
};
const answered = () => new HttpError(409, "not_pending", "This request was already answered.");

/* ---------- price requests: the shop sends prices, the client approves ---------- */
/** Exactly what the client saw and approved. The order is made from these numbers. */
export interface QuoteSnapshot {
  prices: number[];
  deliveryFee: number;
  rate: number | null;
  currency: Currency;
  lines: { productId: string; nameAr: string; nameEn: string; qty: number; basePrice: number; unitPrice: number; lineTotal: number; options: { nameAr: string; nameEn: string; priceDelta: number }[] }[];
  subtotal: number;
  taxes: { nameAr: string; nameEn: string; amount: number }[];
  taxTotal: number;
  total: number;
  itemsCount: number;
}

export const quoteOf = (r: RequestRow): QuoteSnapshot | null => (r.quoteJson ? (JSON.parse(r.quoteJson) as QuoteSnapshot) : null);
const linesOf = (r: RequestRow) => JSON.parse(r.linesJson) as RequestLine[];

/** Starting prices for the staff form: what this client would pay today (their price, price list or menu). */
export function suggestedQuote(tx: Q, r: RequestRow) {
  const q = priceOrder(tx, toOrderInput(r.clientId, { fulfilment: r.fulfilment, lines: linesOf(r) }));
  return {
    currency: q.currency,
    deliveryFee: r.fulfilment === "delivery" ? q.deliveryFee : 0,
    lines: q.lines.map((l) => ({ basePrice: l.basePrice, optionsDelta: roundMoney(l.unitPrice - l.basePrice, q.currency) })),
  };
}

const quoteBodySchema = (n: number) =>
  z.object({
    prices: z.array(z.number().finite().min(0).max(1e9)).length(n, "Give a price for every item."),
    deliveryFee: z.number().finite().min(0).max(1e9).default(0),
  });

/** Prices a request at the shop's numbers without saving anything (the live preview, and what is sent). */
export function buildQuote(tx: Q, r: RequestRow, body: unknown): QuoteSnapshot {
  const lines = linesOf(r);
  const p = parse(quoteBodySchema(lines.length), body);
  const currency = saleCurrency();
  const deliveryFee = r.fulfilment === "delivery" ? p.deliveryFee : 0;
  const q = priceOrder(tx, toOrderInput(r.clientId, { fulfilment: r.fulfilment, lines }), localDate(), { presetPrices: p.prices, presetCurrency: currency, presetDeliveryFee: deliveryFee });
  return {
    prices: q.lines.map((l) => l.basePrice),
    deliveryFee: q.deliveryFee,
    rate: q.rate,
    currency: q.currency,
    lines: q.lines.map((l) => ({ productId: l.productId, nameAr: l.nameAr, nameEn: l.nameEn, qty: l.qty, basePrice: l.basePrice, unitPrice: l.unitPrice, lineTotal: l.lineTotal, options: l.options.map((o) => ({ nameAr: o.nameAr, nameEn: o.nameEn, priceDelta: o.priceDelta })) })),
    subtotal: q.subtotal,
    taxes: q.taxes.map((t) => ({ nameAr: t.nameAr, nameEn: t.nameEn, amount: t.amount })),
    taxTotal: q.taxTotal,
    total: q.total,
    itemsCount: q.itemsCount,
  };
}

/** A request the shop may price. One already priced can be priced again until the client approves. */
export function quotableRequest(tx: Q, id: string) {
  const r = requestRow(tx, id);
  if (!r.needsPrice) throw new HttpError(409, "has_prices", "This client sees prices: accept or decline the request instead.");
  if (r.status !== "pending" && r.status !== "quoted") throw answered();
  return r;
}

export function sendQuote(tx: Q, id: string, userId: string, body: unknown) {
  const r = quotableRequest(tx, id);
  const q = buildQuote(tx, r, body);
  const again = r.status === "quoted";
  tx.update(orderRequests)
    .set({ status: "quoted", quotedTotal: q.total, currency: q.currency, quoteJson: JSON.stringify(q), quotedBy: userId, quotedAt: nowIso(), clientReply: "", updatedAt: nowIso(), syncedAt: null })
    .where(eq(orderRequests.id, id))
    .run();
  notifyClient(tx, r.clientId, {
    kind: "order_quoted",
    titleAr: again ? `💰 أسعار جديدة لطلبك #${r.number}` : `💰 أسعار طلبك #${r.number} جاهزة`,
    titleEn: again ? `💰 New prices for your order #${r.number}` : `💰 Prices for your order #${r.number} are ready`,
    bodyAr: `الإجمالي ${formatMoney(q.total, q.currency, "ar")} · افتح الطلب ووافق ليبدأ التحضير`,
    bodyEn: `Total ${formatMoney(q.total, q.currency, "en")} · open it and approve to get it made`,
    link: `/portal/orders/${id}`,
    refId: id,
  });
  return { request: r, quote: q };
}

const orderInputOf = (tx: Q, r: RequestRow): OrderInput => {
  const creditMethod = tx.select().from(paymentMethods).where(and(eq(paymentMethods.kind, "credit"), eq(paymentMethods.active, true), isNull(paymentMethods.deletedAt))).orderBy(asc(paymentMethods.sort)).get();
  if (!creditMethod) throw new HttpError(409, "no_credit_method", "Add an active “On credit” payment method first (Settings → Money).");
  const payNote = r.paymentChoice === "on_delivery" ? "الدفع عند الاستلام / Pay on delivery" : "";
  const note = [payNote, r.note].filter(Boolean).join(" · ").slice(0, 300);
  return { ...toOrderInput(r.clientId, { fulfilment: r.fulfilment, lines: linesOf(r), note }), gifts: giftsOf(r), methodId: creditMethod.id, paidAmount: 0 };
};

/**
 * Makes the real order for a request: stock, the client's account and the receipt in one go.
 * A change to an order already made first cancels that order (stock, money and debt go back),
 * then the new one is made, so the old and new never both count.
 */
function placeOrder(tx: Q, r: RequestRow, userId: string, opts: OrderOptions = {}, extra: Partial<OrderInput> = {}) {
  const input: OrderInput = { ...orderInputOf(tx, r), ...extra };
  if (!extra.gifts) input.gifts = giftsOf(r);
  // The offers the client saw when asking (dates, days, hours) still hold when the shop answers later.
  opts = { promoAt: new Date(r.editedAt ?? r.createdAt), ...opts };
  let replaced: typeof orders.$inferSelect | null = null;
  if (r.editOfOrderId) {
    const old = tx.select().from(orders).where(and(eq(orders.id, r.editOfOrderId), isNull(orders.deletedAt))).get();
    if (!old || old.status !== "confirmed")
      throw new HttpError(409, "edit_order_closed", `Invoice #${old?.number ?? ""} was already ${old?.status ?? "removed"}, so this change can't replace it. Decline the change.`);
    replaced = cancelOrder(tx, old.id, userId, `Replaced by the client's change (request #${r.number})`);
    input.note = [`بدل الفاتورة #${old.number} / Replaces #${old.number}`, input.note].filter(Boolean).join(" · ").slice(0, 300);
  }
  const order = createOrder(tx, input, userId, { source: "portal", ...opts });
  // Every request that pointed at the old invoice now follows the new one.
  if (replaced) tx.update(orderRequests).set({ orderId: order.id, updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.orderId, replaced.id)).run();
  tx.update(orderRequests).set({ status: "accepted", decidedBy: userId, decidedAt: nowIso(), orderId: order.id, updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.id, r.id)).run();
  return { order, replaced };
}

/** Makes the real order from the approved prices. */
function placeQuotedOrder(tx: Q, r: RequestRow, userId: string) {
  const q = quoteOf(r);
  if (!q) throw new HttpError(409, "no_quote", "This request has no prices yet.");
  const out = placeOrder(tx, r, userId, { presetPrices: q.prices, presetCurrency: q.currency, presetRate: q.rate, presetDeliveryFee: q.deliveryFee }, { deliveryFee: q.deliveryFee });
  tx.update(orderRequests).set({ quotedTotal: out.order.priced.total }).where(eq(orderRequests.id, r.id)).run();
  return out;
}

/** The client said yes. The order is made right away; if it can't be (day closed, credit limit…) staff finish it. */
export function approveQuote(tx: Q, clientId: string, id: string) {
  const r = requestRow(tx, id);
  if (r.clientId !== clientId) throw notFound("request");
  if (r.status !== "quoted") throw new HttpError(409, "not_quoted", "These prices are not waiting for your answer any more.");
  tx.update(orderRequests).set({ status: "approved", approvedAt: nowIso(), updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.id, id)).run();
  const name = clientName(tx, clientId);
  const total = (lang: "ar" | "en") => formatMoney(r.quotedTotal, r.currency, lang);
  let order: ReturnType<typeof createOrder> | null = null;
  let problem = "";
  try {
    // A savepoint: if making the order fails, the client's approval above is still kept.
    order = tx.transaction((sp) => placeQuotedOrder(sp, r, r.quotedBy!).order);
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    problem = e.message;
  }
  notifyStaff(
    tx,
    order
      ? {
          kind: "quote_approved",
          titleAr: `✅ ${name} وافق على الأسعار`,
          titleEn: `✅ ${name} approved the prices`,
          bodyAr: `طلب #${r.number} صار فاتورة #${order.number} · ${total("ar")}`,
          bodyEn: `Request #${r.number} is now invoice #${order.number} · ${total("en")}`,
          link: `/requests?id=${id}`,
          refId: id,
        }
      : {
          kind: "quote_approved",
          titleAr: `✅ ${name} وافق على الأسعار — كمّل الطلب`,
          titleEn: `✅ ${name} approved the prices — finish the order`,
          bodyAr: `طلب #${r.number} · ما انعمل تلقائياً: ${problem}`,
          bodyEn: `Request #${r.number} · not placed automatically: ${problem}`,
          link: `/requests?id=${id}`,
          refId: id,
        },
  );
  return { placed: !!order, orderNumber: order?.number ?? null };
}

/** The client said no to the prices: the request closes and staff are told why. */
export function rejectQuote(tx: Q, clientId: string, id: string, reason: string) {
  const r = requestRow(tx, id);
  if (r.clientId !== clientId) throw notFound("request");
  if (r.status !== "quoted") throw new HttpError(409, "not_quoted", "These prices are not waiting for your answer any more.");
  tx.update(orderRequests).set({ status: "cancelled", clientReply: reason, decidedAt: nowIso(), updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.id, id)).run();
  const name = clientName(tx, clientId);
  notifyStaff(tx, {
    kind: "quote_rejected",
    titleAr: `❌ ${name} ما وافق على الأسعار`,
    titleEn: `❌ ${name} turned down the prices`,
    bodyAr: `طلب #${r.number}${reason ? ` · ${reason}` : ""}`,
    bodyEn: `Request #${r.number}${reason ? ` · ${reason}` : ""}`,
    link: `/requests?id=${id}`,
    refId: id,
  });
}

/** Staff accept: the request becomes a real order (stock, client account, receipt) in one go. */
/**
 * `asSold`: the cashier loaded the request into the basket and may have changed items, discount and payment.
 * Only for a plain new request (not priced by the shop, not a change of an invoice); the client stays the request's client.
 */
export function acceptOrderRequest(tx: Q, id: string, userId: string, asSold?: OrderInput, staffGifts: GiftInput[] = []) {
  const r = requestRow(tx, id);
  let placed: ReturnType<typeof placeOrder>;
  if (asSold) {
    if (r.status !== "pending") throw answered();
    if (r.needsPrice || r.editOfOrderId) throw new HttpError(409, "request_not_editable", "This request can't be changed at the cashier: answer it from Client requests.");
    // paidAmount spelled out: the portal default (0 paid, all on account) must not leak into a cash sale
    placed = placeOrder(tx, r, userId, {}, { ...asSold, clientId: r.clientId, type: "normal", employeeId: null, paidAmount: asSold.paidAmount ?? null });
  } else if (r.status === "approved") placed = placeQuotedOrder(tx, r, userId);
  else if (r.status !== "pending") throw answered();
  else if (r.needsPrice) throw new HttpError(409, "needs_price", "Send this client the prices first: they approve them before it becomes an order.");
  else placed = placeOrder(tx, r, userId, {}, staffGifts.length ? { gifts: [...giftsOf(r), ...staffGifts] } : {});
  const { order, replaced } = placed;
  const total = (lang: "ar" | "en") => formatMoney(order.priced.total, order.priced.currency, lang);
  notifyClient(
    tx,
    r.clientId,
    replaced
      ? {
          kind: "order_edit_accepted",
          titleAr: `تم قبول تعديلك على الفاتورة #${replaced.number} ✅`,
          titleEn: `Your change to invoice #${replaced.number} was accepted ✅`,
          bodyAr: `الفاتورة الجديدة #${order.number} · ${total("ar")}`,
          bodyEn: `New invoice #${order.number} · ${total("en")}`,
          link: `/portal/orders/${id}`,
          refId: id,
        }
      : {
          kind: "order_accepted",
          titleAr: `تم قبول طلبك #${r.number} ✅`,
          titleEn: `Your order #${r.number} was accepted ✅`,
          bodyAr: `الفاتورة #${order.number} · ${total("ar")}`,
          bodyEn: `Invoice #${order.number} · ${total("en")}`,
          link: `/portal/orders/${id}`,
          refId: id,
        },
  );
  return { request: r, order, replaced };
}

export function declineOrderRequest(tx: Q, id: string, userId: string, reason: string) {
  const r = requestRow(tx, id);
  if (!isOpen(r.status)) throw answered();
  // A new order needs a reason; for a change the client still has the order they had, so it's optional.
  if (!r.editOfOrderId && reason.length < 2) throw new HttpError(400, "reason_required", "Write a short reason: the client sees it.");
  tx.update(orderRequests).set({ status: "declined", decidedBy: userId, decidedAt: nowIso(), declineReason: reason, updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.id, id)).run();
  const old = r.editOfOrderId ? tx.select({ number: orders.number }).from(orders).where(eq(orders.id, r.editOfOrderId)).get() : null;
  notifyClient(
    tx,
    r.clientId,
    r.editOfOrderId
      ? {
          kind: "order_edit_declined",
          titleAr: `ما انقبل تعديلك على الفاتورة #${old?.number ?? ""}`,
          titleEn: `Your change to invoice #${old?.number ?? ""} was declined`,
          bodyAr: [reason, "طلبك الأصلي باقي متل ما هو"].filter(Boolean).join(" · "),
          bodyEn: [reason, "Your original order stays as it was"].filter(Boolean).join(" · "),
          link: `/portal/orders/${id}`,
          refId: id,
        }
      : {
          kind: "order_declined",
          titleAr: `تعذّر قبول طلبك #${r.number}`,
          titleEn: `Your order #${r.number} was declined`,
          bodyAr: reason,
          bodyEn: reason,
          link: `/portal/orders/${id}`,
          refId: id,
        },
  );
  return r;
}

/* ---------- the client changes an order ---------- */
export type EditInput = RequestBody & { paymentChoice: "on_account" | "on_delivery"; note: string };

/** The gift pieces an invoice got from a choice, for the client to start from when changing it. */
export const orderGifts = (tx: Q, orderId: string): GiftInput[] =>
  tx
    .select({ productId: orderLines.productId, qty: orderLines.qty, discountRule: orderLines.discountRule })
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .all()
    .filter((l) => l.discountRule.startsWith("gift:"))
    .map((l) => ({ ruleId: l.discountRule.slice(5), productId: l.productId, qty: l.qty }));

/** Requests still waiting on someone: the client may change them, and staff may still answer them. */
export const OPEN_REQUEST_STATUSES = ["pending", "quoted", "approved"] as const;
const isOpen = (s: RequestRow["status"]) => (OPEN_REQUEST_STATUSES as readonly string[]).includes(s);

/** The change waiting on this order, if any: one at a time. */
export const openEditOf = (tx: Q, orderId: string) =>
  tx.select().from(orderRequests).where(and(eq(orderRequests.editOfOrderId, orderId), inArray(orderRequests.status, [...OPEN_REQUEST_STATUSES]), isNull(orderRequests.deletedAt))).get();

/** An order the client may still change: theirs, from the portal, not delivered or cancelled, on an open day. */
function editableOrder(tx: Q, clientId: string, orderId: string, exceptRequestId?: string) {
  const o = tx.select().from(orders).where(and(eq(orders.id, orderId), isNull(orders.deletedAt))).get();
  if (!o || o.clientId !== clientId || o.source !== "portal") throw notFound("order");
  if (o.status === "delivered") throw new HttpError(409, "order_delivered", "This order was already delivered, so it can't be changed.");
  if (o.status === "cancelled") throw new HttpError(409, "order_cancelled", "This order was cancelled, so it can't be changed.");
  try {
    assertDayOpen(tx, o.businessDate);
    assertDayOpen(tx, localDate());
  } catch (e) {
    if (e instanceof HttpError && e.code === "day_closed") throw new HttpError(409, "shop_day_closed", "The shop already closed that day's accounts: call the shop to change this order.");
    throw e;
  }
  if (tx.select({ id: returns.id }).from(returns).where(and(eq(returns.orderId, o.id), isNull(returns.deletedAt))).get())
    throw new HttpError(409, "order_returned", "Part of this order was already returned, so it can't be changed here. Call the shop.");
  const open = openEditOf(tx, o.id);
  if (open && open.id !== exceptRequestId) throw new HttpError(409, "edit_pending", `A change to this order is already waiting for the shop (request #${open.number}).`);
  return o;
}

const snapshotOf = (r: RequestRow) => ({ fulfilment: r.fulfilment, paymentChoice: r.paymentChoice, note: r.note, lines: linesOf(r), gifts: giftsOf(r) });

/** The lines of an invoice as a cart: what the client starts from when changing it. */
export const orderAsLines = (tx: Q, orderId: string): RequestLine[] =>
  tx
    .select({ productId: orderLines.productId, qty: orderLines.qty, optionsJson: orderLines.optionsJson, discountRule: orderLines.discountRule })
    .from(orderLines)
    .where(eq(orderLines.orderId, orderId))
    .all()
    .filter((l) => !l.discountRule.startsWith("gift:"))
    .map((l) => ({ productId: l.productId, qty: l.qty, optionIds: (JSON.parse(l.optionsJson) as { id?: string }[]).map((o) => o.id ?? "").filter(Boolean) }));

/**
 * The client changes what they asked for.
 * Still waiting (pending, priced or approved-not-placed) → changed in place, back to "pending" (prices asked again).
 * Already an order → a new request "change of invoice #N" that staff accept (the order is replaced) or decline.
 */
export function editOrderRequest(tx: Q, clientId: string, id: string, p: EditInput) {
  if (!p.lines.length) throw new HttpError(400, "empty_order", "Add at least one item.");
  const r = requestRow(tx, id);
  if (r.clientId !== clientId) throw notFound("request");
  if (isOpen(r.status)) return editWaitingRequest(tx, r, p);
  if (r.status === "accepted" && r.orderId) return requestOrderEdit(tx, r, r.orderId, p);
  throw new HttpError(409, "not_editable", "This order can't be changed any more.");
}

function editWaitingRequest(tx: Q, r: RequestRow, p: EditInput) {
  // A change of an invoice keeps the way it is paid; it must still be changeable.
  const paymentChoice = r.editOfOrderId ? r.paymentChoice : p.paymentChoice;
  if (r.editOfOrderId) editableOrder(tx, r.clientId, r.editOfOrderId, r.id);
  const q = portalQuote(tx, r.clientId, p);
  const needsPrice = !showsPrices(tx, r.clientId);
  const at = nowIso();
  tx.update(orderRequests)
    .set({ status: "pending", fulfilment: p.fulfilment, paymentChoice, note: p.note, linesJson: JSON.stringify(p.lines), giftsJson: JSON.stringify(q.gifts), quotedTotal: needsPrice ? 0 : q.total, currency: q.currency, itemsCount: q.itemsCount, needsPrice, quoteJson: "", quotedBy: null, quotedAt: null, approvedAt: null, clientReply: "", editedAt: at, updatedAt: at, syncedAt: null })
    .where(eq(orderRequests.id, r.id))
    .run();
  // The version staff saw before is kept here: the requests page shows what changed.
  writeAudit(tx, { userId: null, action: "edit", entity: "order_request", entityId: r.id, before: { ...snapshotOf(r), status: r.status, byClient: true }, after: { fulfilment: p.fulfilment, paymentChoice, note: p.note, lines: p.lines, status: "pending", byClient: true } });
  const name = clientName(tx, r.clientId);
  notifyStaff(tx, {
    kind: "request_edited",
    titleAr: `✎ ${name} عدّل الطلب #${r.number}`,
    titleEn: `✎ ${name} edited request #${r.number}`,
    bodyAr: needsPrice ? `${q.itemsCount} قطعة · حط الأسعار من جديد` : `${q.itemsCount} قطعة · ${formatMoney(q.total, q.currency, "ar")}`,
    bodyEn: needsPrice ? `${q.itemsCount} items · set the prices again` : `${q.itemsCount} items · ${formatMoney(q.total, q.currency, "en")}`,
    link: `/requests?id=${r.id}`,
    refId: r.id,
  });
  return { id: r.id, number: r.number, needsPrice, quote: needsPrice ? null : q, editOf: null as number | null };
}

function requestOrderEdit(tx: Q, r: RequestRow, orderId: string, p: EditInput) {
  const o = editableOrder(tx, r.clientId, orderId);
  const q = portalQuote(tx, r.clientId, p);
  const needsPrice = !showsPrices(tx, r.clientId);
  const id = newId();
  const number = nextNumber(tx, orderRequests, orderRequests.number);
  tx.insert(orderRequests)
    .values({ id, number, clientId: r.clientId, fulfilment: p.fulfilment, paymentChoice: r.paymentChoice, note: p.note, linesJson: JSON.stringify(p.lines), giftsJson: JSON.stringify(q.gifts), quotedTotal: needsPrice ? 0 : q.total, currency: q.currency, itemsCount: q.itemsCount, needsPrice, editOfOrderId: o.id })
    .run();
  writeAudit(tx, { userId: null, action: "create", entity: "order_request", entityId: id, before: { order: o.number, fulfilment: o.fulfilment, lines: orderAsLines(tx, o.id), byClient: true }, after: { fulfilment: p.fulfilment, note: p.note, lines: p.lines, byClient: true } });
  const name = clientName(tx, r.clientId);
  notifyStaff(tx, {
    kind: "order_edit",
    titleAr: `✎ ${name} بدو يعدّل الفاتورة #${o.number}`,
    titleEn: `✎ ${name} wants to change invoice #${o.number}`,
    bodyAr: `طلب تعديل #${number} · ${q.itemsCount} قطعة${needsPrice ? " · حط الأسعار" : ` · ${formatMoney(q.total, q.currency, "ar")}`}`,
    bodyEn: `Change request #${number} · ${q.itemsCount} items${needsPrice ? " · set the prices" : ` · ${formatMoney(q.total, q.currency, "en")}`}`,
    link: `/requests?id=${id}`,
    refId: id,
  });
  return { id, number, needsPrice, quote: needsPrice ? null : q, editOf: o.number as number | null };
}

/** What the client sees about changing a request: can they, and how did their last change go. */
export function editStateOf(tx: Q, clientId: string, rows: RequestRow[]) {
  const edits = tx
    .select({ id: orderRequests.id, number: orderRequests.number, status: orderRequests.status, declineReason: orderRequests.declineReason, editOfOrderId: orderRequests.editOfOrderId })
    .from(orderRequests)
    .where(and(eq(orderRequests.clientId, clientId), isNotNull(orderRequests.editOfOrderId), ne(orderRequests.status, "cancelled"), isNull(orderRequests.deletedAt)))
    .orderBy(desc(orderRequests.number))
    .all();
  const orderIds = [...new Set(rows.flatMap((r) => [r.orderId, r.editOfOrderId]).filter((x): x is string => !!x))];
  const ords = new Map((orderIds.length ? tx.select({ id: orders.id, number: orders.number, status: orders.status, source: orders.source }).from(orders).where(inArray(orders.id, orderIds)).all() : []).map((o) => [o.id, o]));
  return (r: RequestRow) => {
    const order = r.orderId ? ords.get(r.orderId) : undefined;
    // The newest change asked on this request's invoice (other than this request itself).
    const last = r.orderId ? edits.find((e) => e.editOfOrderId === r.orderId && e.id !== r.id) : undefined;
    const lastOpen = !!last && isOpen(last.status);
    const editable: "request" | "order" | null = isOpen(r.status) ? "request" : r.status === "accepted" && order?.status === "confirmed" && order.source === "portal" && !lastOpen ? "order" : null;
    const of = r.editOfOrderId ? ords.get(r.editOfOrderId) : undefined;
    return {
      editable,
      editedAt: r.editedAt,
      editOf: of ? { id: of.id, number: of.number } : null,
      orderEdit: last && last.status !== "accepted" ? { id: last.id, number: last.number, status: last.status, declineReason: last.declineReason } : null,
    };
  };
}

/** Called when staff deliver or cancel an order that came from the portal. */
export function notifyOrderStatus(tx: Q, orderId: string, status: "delivered" | "cancelled", reason = "") {
  // The first request for this invoice: a change of an order points at the same invoice too.
  const r = tx.select().from(orderRequests).where(eq(orderRequests.orderId, orderId)).orderBy(asc(orderRequests.number)).get();
  if (!r) return;
  notifyClient(tx, r.clientId, status === "delivered"
    ? { kind: "order_delivered", titleAr: `تم تسليم طلبك #${r.number} 🎉`, titleEn: `Your order #${r.number} was delivered 🎉`, link: `/portal/orders/${r.id}`, refId: r.id }
    : { kind: "order_cancelled", titleAr: `أُلغي طلبك #${r.number}`, titleEn: `Your order #${r.number} was cancelled`, bodyAr: reason, bodyEn: reason, link: `/portal/orders/${r.id}`, refId: r.id });
}

/** Tells a portal client who is bringing their order, with the phone number to reach them. */
export function notifyDeliveryAssigned(tx: Q, orderId: string, employeeId: string) {
  const r = tx.select().from(orderRequests).where(eq(orderRequests.orderId, orderId)).orderBy(asc(orderRequests.number)).get();
  const e = tx.select({ name: employees.name, phone: employees.phone }).from(employees).where(eq(employees.id, employeeId)).get();
  if (!r || !e) return;
  notifyClient(tx, r.clientId, {
    kind: "order_assigned",
    titleAr: `${e.name} رح يوصّل طلبك #${r.number} 🛵`,
    titleEn: `${e.name} will deliver your order #${r.number} 🛵`,
    bodyAr: e.phone ? `رقمه: ${e.phone}` : "",
    bodyEn: e.phone ? `Phone: ${e.phone}` : "",
    link: `/portal/orders/${r.id}`,
    refId: r.id,
  });
}

/** Who is bringing this order, for the client's own order page. Nothing once it is cancelled or for a pickup. */
export function deliveryPersonOf(tx: Q, orderId: string | null) {
  if (!orderId) return null;
  const o = tx.select({ assignedTo: orders.assignedTo, fulfilment: orders.fulfilment, status: orders.status }).from(orders).where(eq(orders.id, orderId)).get();
  if (!o?.assignedTo || o.fulfilment !== "delivery" || o.status === "cancelled") return null;
  const e = tx.select({ name: employees.name, phone: employees.phone }).from(employees).where(eq(employees.id, o.assignedTo)).get();
  return e ? { name: e.name, phone: e.phone } : null;
}

/* ---------- what clients report about their orders ---------- */
/** A client can have a few reports open on one order at a time, so a stuck button cannot flood the staff bell. */
const MAX_OPEN_REPORTS = 3;

const REPORT_CATEGORY: Record<(typeof orderReports.$inferInsert)["category"], { ar: string; en: string }> = {
  late: { ar: "الطلب تأخر", en: "Order is late" },
  missing: { ar: "في شي ناقص", en: "Something is missing" },
  wrong: { ar: "الطلب غلط", en: "Wrong order" },
  quality: { ar: "مشكلة بالجودة", en: "Quality problem" },
  payment: { ar: "مشكلة بالحساب", en: "Payment problem" },
  other: { ar: "شي تاني", en: "Something else" },
};

export function createOrderReport(tx: Q, clientId: string, requestId: string, p: { category: (typeof orderReports.$inferInsert)["category"]; message: string }) {
  const r = tx.select().from(orderRequests).where(and(eq(orderRequests.id, requestId), eq(orderRequests.clientId, clientId), isNull(orderRequests.deletedAt))).get();
  if (!r) throw notFound("request");
  const open = tx.select({ id: orderReports.id }).from(orderReports).where(and(eq(orderReports.requestId, r.id), eq(orderReports.status, "open"), isNull(orderReports.deletedAt))).all();
  if (open.length >= MAX_OPEN_REPORTS) throw new HttpError(409, "too_many_reports", "The shop is still looking at your earlier reports on this order.");
  const id = newId();
  tx.insert(orderReports).values({ id, requestId: r.id, clientId, category: p.category, message: p.message }).run();
  const name = clientName(tx, clientId);
  const cat = REPORT_CATEGORY[p.category];
  notifyStaff(tx, {
    kind: "order_report",
    titleAr: `⚠️ بلاغ من ${name}`,
    titleEn: `⚠️ Report from ${name}`,
    bodyAr: `طلب #${r.number} · ${cat.ar} · ${p.message}`.slice(0, 200),
    bodyEn: `Order #${r.number} · ${cat.en} · ${p.message}`.slice(0, 200),
    link: `/requests?tab=reports&id=${id}`,
    refId: id,
  });
  return { id };
}

export function resolveOrderReport(tx: Q, id: string, userId: string, reply: string) {
  const rep = tx.select().from(orderReports).where(and(eq(orderReports.id, id), isNull(orderReports.deletedAt))).get();
  if (!rep) throw notFound("report");
  if (rep.status !== "open") throw new HttpError(409, "report_closed", "This report was already answered.");
  tx.update(orderReports).set({ status: "resolved", reply, resolvedBy: userId, resolvedAt: nowIso(), updatedAt: nowIso(), syncedAt: null }).where(eq(orderReports.id, id)).run();
  const r = tx.select({ number: orderRequests.number }).from(orderRequests).where(eq(orderRequests.id, rep.requestId)).get();
  notifyClient(tx, rep.clientId, {
    kind: "report_answered",
    titleAr: `رد المحل على بلاغك للطلب #${r?.number ?? ""}`,
    titleEn: `The shop answered your report on order #${r?.number ?? ""}`,
    bodyAr: reply,
    bodyEn: reply,
    link: `/portal/orders/${rep.requestId}`,
    refId: rep.requestId,
  });
}

/* ---------- subscriptions ---------- */
export function createSubscriptionRequest(tx: Q, clientId: string, p: { planId: string; note: string }) {
  const plan = tx.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, p.planId), eq(subscriptionPlans.active, true), isNull(subscriptionPlans.deletedAt))).get();
  if (!plan) throw notFound("plan");
  if (subscriptionStatus(tx, clientId, localDate())) throw new HttpError(409, "has_subscription", "You already have an active subscription.");
  const open = tx.select({ id: subscriptionRequests.id }).from(subscriptionRequests).where(and(eq(subscriptionRequests.clientId, clientId), eq(subscriptionRequests.status, "pending"))).get();
  if (open) throw new HttpError(409, "request_pending", "You already have a subscription request waiting.");
  const id = newId();
  tx.insert(subscriptionRequests).values({ id, clientId, planId: plan.id, note: p.note }).run();
  const name = clientName(tx, clientId);
  notifyStaff(tx, {
    kind: "sub_request",
    titleAr: `طلب اشتراك من ${name}`,
    titleEn: `Subscription request from ${name}`,
    bodyAr: `${plan.nameAr} · ${formatMoney(plan.monthlyFee, plan.currency, "ar")} شهرياً`,
    bodyEn: `${plan.nameEn} · ${formatMoney(plan.monthlyFee, plan.currency, "en")} / month`,
    link: `/requests?tab=subscriptions&id=${id}`,
    refId: id,
  });
  return { id };
}

const pendingSubRequest = (tx: Q, id: string) => {
  const r = tx.select().from(subscriptionRequests).where(and(eq(subscriptionRequests.id, id), isNull(subscriptionRequests.deletedAt))).get();
  if (!r) throw notFound("request");
  if (r.status !== "pending") throw new HttpError(409, "not_pending", "This request was already answered.");
  return r;
};

export function acceptSubscriptionRequest(tx: Q, id: string, userId: string) {
  const r = pendingSubRequest(tx, id);
  const plan = tx.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, r.planId), isNull(subscriptionPlans.deletedAt))).get();
  if (!plan) throw notFound("plan");
  const today = localDate();
  if (subscriptionStatus(tx, r.clientId, today)) throw new HttpError(409, "has_subscription", "This client already has an active subscription.");
  const sub = startSubscription(tx, { clientId: r.clientId, planId: plan.id, startDate: today, userId, rate: rateFor(plan.currency), today });
  tx.update(subscriptionRequests).set({ status: "accepted", decidedBy: userId, decidedAt: nowIso(), subscriptionId: sub.id, updatedAt: nowIso(), syncedAt: null }).where(eq(subscriptionRequests.id, id)).run();
  notifyClient(tx, r.clientId, {
    kind: "sub_accepted",
    titleAr: `تم تفعيل اشتراكك: ${plan.nameAr} ✅`,
    titleEn: `Your ${plan.nameEn} subscription is active ✅`,
    bodyAr: `حتى ${sub.endDate}`,
    bodyEn: `Until ${sub.endDate}`,
    link: "/portal/subscription",
    refId: id,
  });
  return { request: r, subscription: sub };
}

export function declineSubscriptionRequest(tx: Q, id: string, userId: string, reason: string) {
  const r = pendingSubRequest(tx, id);
  tx.update(subscriptionRequests).set({ status: "declined", decidedBy: userId, decidedAt: nowIso(), declineReason: reason, updatedAt: nowIso(), syncedAt: null }).where(eq(subscriptionRequests.id, id)).run();
  notifyClient(tx, r.clientId, { kind: "sub_declined", titleAr: "تعذّر قبول طلب الاشتراك", titleEn: "Your subscription request was declined", bodyAr: reason, bodyEn: reason, link: "/portal/subscription", refId: id });
  return r;
}

export const accountOf = (tx: Q, clientId: string) => tx.select().from(clientAccounts).where(and(eq(clientAccounts.clientId, clientId), isNull(clientAccounts.deletedAt))).get();
