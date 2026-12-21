import { and, count, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { auditLog, clients, options, orderLines, orderReports, orderRequests, orders, products, subscriptionPlans, subscriptionRequests, users } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { requireAuth, requirePerm } from "../lib/auth.js";
import { h, HttpError, parse } from "../lib/util.js";
import { clientBalanceUsd } from "../services/money.js";
import { listNotifications, markRead, unreadCount } from "../services/notifications.js";
import { priceOrder } from "../services/orders.js";
import { acceptOrderRequest, acceptSubscriptionRequest, buildQuote, declineOrderRequest, declineSubscriptionRequest, giftsOf, OPEN_REQUEST_STATUSES, quotableRequest, quoteOf, resolveOrderReport, sendQuote, suggestedQuote, type RequestLine } from "../services/portal.js";
import { giftsSchema } from "./orders.js";

/** Staff side of the client portal: the requests inbox. */
export const requestsRouter = Router();

const statusQuery = z.object({ status: z.enum(["pending", "accepted", "declined", "cancelled", "all"]).default("pending") });
/** Order requests still open: new ones, priced ones waiting for the client, and approved ones to finish. */
const OPEN_ORDER_STATUSES = OPEN_REQUEST_STATUSES;

/** What the client had before they changed a waiting request: the newest snapshot the portal saved. */
const previousVersions = (ids: string[]) => {
  const out = new Map<string, { fulfilment: "pickup" | "delivery"; note: string; lines: RequestLine[] }>();
  if (!ids.length) return out;
  const rows = db
    .select({ entityId: auditLog.entityId, beforeJson: auditLog.beforeJson })
    .from(auditLog)
    .where(and(eq(auditLog.entity, "order_request"), eq(auditLog.action, "edit"), isNull(auditLog.userId), inArray(auditLog.entityId, ids)))
    .orderBy(desc(auditLog.createdAt))
    .all();
  for (const a of rows) {
    if (!a.entityId || out.has(a.entityId) || !a.beforeJson) continue;
    const b = JSON.parse(a.beforeJson) as { byClient?: boolean; fulfilment: "pickup" | "delivery"; note: string; lines: RequestLine[] };
    if (b.byClient && Array.isArray(b.lines)) out.set(a.entityId, { fulfilment: b.fulfilment, note: b.note ?? "", lines: b.lines });
  }
  return out;
};

requestsRouter.get(
  "/counts",
  requireAuth,
  h((_req, res) => {
    // Priced requests wait for the client, not for staff, so they are not counted.
    const pendingOrders = db.select({ n: count() }).from(orderRequests).where(and(inArray(orderRequests.status, ["pending", "approved"]), isNull(orderRequests.deletedAt))).get()?.n ?? 0;
    const pendingSubscriptions = db.select({ n: count() }).from(subscriptionRequests).where(and(eq(subscriptionRequests.status, "pending"), isNull(subscriptionRequests.deletedAt))).get()?.n ?? 0;
    const openReports = db.select({ n: count() }).from(orderReports).where(and(eq(orderReports.status, "open"), isNull(orderReports.deletedAt))).get()?.n ?? 0;
    res.json({ orders: pendingOrders, subscriptions: pendingSubscriptions, reports: openReports });
  }),
);

requestsRouter.get(
  "/orders",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const q = parse(statusQuery, req.query);
    const rows = db
      .select({ r: orderRequests, clientName: clients.name, clientPhone: clients.phone, decidedByName: users.name })
      .from(orderRequests)
      .innerJoin(clients, eq(orderRequests.clientId, clients.id))
      .leftJoin(users, eq(orderRequests.decidedBy, users.id))
      .where(and(isNull(orderRequests.deletedAt), q.status === "all" ? undefined : q.status === "pending" ? inArray(orderRequests.status, [...OPEN_ORDER_STATUSES]) : eq(orderRequests.status, q.status)))
      .orderBy(q.status === "pending" ? orderRequests.number : desc(orderRequests.number))
      .limit(200)
      .all();
    const lines = rows.map((x) => JSON.parse(x.r.linesJson) as RequestLine[]);
    const giftIds = [...new Set(rows.flatMap((x) => giftsOf(x.r).map((g) => g.productId)))];
    const giftNames = new Map((giftIds.length ? db.select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn }).from(products).where(inArray(products.id, giftIds)).all() : []).map((p) => [p.id, p]));
    const giftsNamed = (r: (typeof rows)[number]["r"]) => giftsOf(r).map((g) => ({ ...g, nameAr: giftNames.get(g.productId)?.nameAr ?? "—", nameEn: giftNames.get(g.productId)?.nameEn ?? "—" }));
    // Offers with gift pieces this request reaches, and how many are still to pick (staff pick them on accept).
    const giftOffersOf = (r: (typeof rows)[number]["r"]) => {
      if (!(OPEN_ORDER_STATUSES as readonly string[]).includes(r.status) || r.needsPrice || r.status !== "pending") return [];
      try {
        const q = priceOrder(db, { clientId: r.clientId, type: "normal", fulfilment: r.fulfilment, lines: JSON.parse(r.linesJson), gifts: giftsOf(r) }, undefined, { source: "portal", promoAt: new Date(r.editedAt ?? r.createdAt) });
        return q.promos.applied
          .filter((p) => p.kind === "gift" && p.giftMode !== "fixed")
          .map((p) => ({ id: p.id, nameAr: p.nameAr, nameEn: p.nameEn, giftQty: p.giftQty, giftMode: p.giftMode, giftMissing: p.giftMissing, giftChoices: p.giftChoices }));
      } catch {
        return []; // a product left the menu: accepting will say so
      }
    };
    const previous = previousVersions(rows.filter((x) => x.r.editedAt).map((x) => x.r.id));
    const allLines = [...lines.flat(), ...[...previous.values()].flatMap((p) => p.lines)];
    const productIds = [...new Set(allLines.map((l) => l.productId))];
    const optionIds = [...new Set(allLines.flatMap((l) => l.optionIds))];
    const prodNames = new Map((productIds.length ? db.select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn }).from(products).where(inArray(products.id, productIds)).all() : []).map((p) => [p.id, p]));
    const optNames = new Map((optionIds.length ? db.select({ id: options.id, nameAr: options.nameAr, nameEn: options.nameEn }).from(options).where(inArray(options.id, optionIds)).all() : []).map((o) => [o.id, o]));
    const named = (ls: RequestLine[]) =>
      ls.map((l) => ({
        productId: l.productId,
        qty: l.qty,
        nameAr: prodNames.get(l.productId)?.nameAr ?? "—",
        nameEn: prodNames.get(l.productId)?.nameEn ?? "—",
        options: l.optionIds.map((o) => optNames.get(o) ?? { id: o, nameAr: "", nameEn: "" }),
      }));
    const orderIds = rows.flatMap((x) => [x.r.orderId, x.r.editOfOrderId]).filter((x): x is string => !!x);
    const linked = new Map((orderIds.length ? db.select({ id: orders.id, number: orders.number, status: orders.status, total: orders.total, currency: orders.currency, fulfilment: orders.fulfilment }).from(orders).where(inArray(orders.id, orderIds)).all() : []).map((o) => [o.id, o]));
    // The invoice a change would replace, line by line, for the old-vs-new comparison.
    const editOfIds = [...new Set(rows.map((x) => x.r.editOfOrderId).filter((x): x is string => !!x))];
    const oldLines = editOfIds.length ? db.select().from(orderLines).where(inArray(orderLines.orderId, editOfIds)).all() : [];
    const editOf = (orderId: string) => {
      const o = linked.get(orderId);
      if (!o) return null;
      return {
        ...o,
        lines: oldLines
          .filter((l) => l.orderId === orderId)
          .map((l) => {
            const opts = JSON.parse(l.optionsJson) as { id: string; nameAr: string; nameEn: string }[];
            return { productId: l.productId, qty: l.qty, nameAr: l.nameAr, nameEn: l.nameEn, options: opts.map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn })) };
          }),
      };
    };
    res.json({
      rows: rows.map((x, i) => ({
        ...x.r,
        clientName: x.clientName,
        clientPhone: x.clientPhone,
        decidedByName: x.decidedByName,
        balanceUsd: (OPEN_ORDER_STATUSES as readonly string[]).includes(x.r.status) ? clientBalanceUsd(db, x.r.clientId) : null,
        quote: quoteOf(x.r),
        quoteJson: undefined,
        order: x.r.orderId ? (linked.get(x.r.orderId) ?? null) : null,
        lines: named(lines[i]!),
        gifts: giftsNamed(x.r),
        giftOffers: giftOffersOf(x.r),
        editOf: x.r.editOfOrderId ? editOf(x.r.editOfOrderId) : null,
        previous: previous.has(x.r.id) ? { ...previous.get(x.r.id)!, lines: named(previous.get(x.r.id)!.lines) } : null,
      })),
    });
  }),
);

requestsRouter.post(
  "/orders/:id/accept",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const out = db.transaction((tx) => {
      // Gift pieces the shop picks for this order's offers (when the offer leaves the choice to staff).
      const body = parse(z.object({ gifts: giftsSchema }), req.body ?? {});
      const r = acceptOrderRequest(tx, id, req.user!.id, undefined, body.gifts ?? []);
      if (r.replaced) writeAudit(tx, { userId: req.user!.id, action: "delete", entity: "order", entityId: r.replaced.id, before: { number: r.replaced.number, total: r.replaced.total }, after: { reason: `Replaced by #${r.order.number} (client's change, request #${r.request.number})` } });
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "order", entityId: r.order.id, after: { fromRequest: r.request.number, number: r.order.number, total: r.order.priced.total, currency: r.order.priced.currency, source: "portal", replaces: r.replaced?.number } });
      return r;
    });
    res.json({ orderId: out.order.id, number: out.order.number, replacedNumber: out.replaced?.number ?? null });
  }),
);

/** Starting prices for the price form: what this client would pay today. */
requestsRouter.get(
  "/orders/:id/suggested-prices",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const r = quotableRequest(db, String(req.params.id));
    try {
      res.json(suggestedQuote(db, r));
    } catch (e) {
      // A product left the menu or the rate is missing: staff can still type the prices by hand.
      if (!(e instanceof HttpError)) throw e;
      res.json({ currency: null, deliveryFee: 0, lines: [], problem: e.message });
    }
  }),
);

/** The totals the client would see for these prices (taxes, delivery), without saving or sending. */
requestsRouter.post(
  "/orders/:id/quote-preview",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const r = quotableRequest(db, String(req.params.id));
    res.json(buildQuote(db, r, req.body));
  }),
);

/** Send the prices: the client gets a notification and approves or turns them down. */
requestsRouter.post(
  "/orders/:id/quote",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const out = db.transaction((tx) => {
      const r = sendQuote(tx, id, req.user!.id, req.body);
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "order_request", entityId: id, after: { number: r.request.number, status: "quoted", total: r.quote.total, currency: r.quote.currency, prices: r.quote.prices, deliveryFee: r.quote.deliveryFee } });
      return r.quote;
    });
    res.json({ quote: out });
  }),
);

requestsRouter.post(
  "/orders/:id/decline",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    // Required for a new order (checked in the service); optional when declining a change of an order.
    const { reason } = parse(z.object({ reason: z.string().trim().max(200).default("") }), req.body ?? {});
    db.transaction((tx) => {
      const r = declineOrderRequest(tx, id, req.user!.id, reason);
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "order_request", entityId: id, after: { number: r.number, status: "declined", reason } });
    });
    res.json({ ok: true });
  }),
);

/* ---------- what clients reported about their orders ---------- */
requestsRouter.get(
  "/reports",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const q = parse(z.object({ status: z.enum(["open", "all"]).default("open") }), req.query);
    const rows = db
      .select({ r: orderReports, clientName: clients.name, clientPhone: clients.phone, requestNumber: orderRequests.number, orderId: orderRequests.orderId, resolvedByName: users.name })
      .from(orderReports)
      .innerJoin(clients, eq(orderReports.clientId, clients.id))
      .innerJoin(orderRequests, eq(orderReports.requestId, orderRequests.id))
      .leftJoin(users, eq(orderReports.resolvedBy, users.id))
      .where(and(isNull(orderReports.deletedAt), q.status === "open" ? eq(orderReports.status, "open") : undefined))
      .orderBy(desc(orderReports.createdAt))
      .limit(200)
      .all();
    res.json({ rows: rows.map((x) => ({ ...x.r, clientName: x.clientName, clientPhone: x.clientPhone, requestNumber: x.requestNumber, orderId: x.orderId, resolvedByName: x.resolvedByName })) });
  }),
);

requestsRouter.post(
  "/reports/:id/resolve",
  requirePerm("orders", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const { reply } = parse(z.object({ reply: z.string().trim().max(500).default("") }), req.body ?? {});
    db.transaction((tx) => {
      resolveOrderReport(tx, id, req.user!.id, reply);
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "order_report", entityId: id, after: { status: "resolved", reply } });
    });
    res.json({ ok: true });
  }),
);

requestsRouter.get(
  "/subscriptions",
  requirePerm("clients", "view"),
  h((req, res) => {
    const q = parse(statusQuery, req.query);
    const rows = db
      .select({ r: subscriptionRequests, clientName: clients.name, clientPhone: clients.phone, plan: subscriptionPlans, decidedByName: users.name })
      .from(subscriptionRequests)
      .innerJoin(clients, eq(subscriptionRequests.clientId, clients.id))
      .innerJoin(subscriptionPlans, eq(subscriptionRequests.planId, subscriptionPlans.id))
      .leftJoin(users, eq(subscriptionRequests.decidedBy, users.id))
      .where(and(isNull(subscriptionRequests.deletedAt), q.status === "all" ? undefined : eq(subscriptionRequests.status, q.status)))
      .orderBy(desc(subscriptionRequests.createdAt))
      .limit(200)
      .all();
    res.json({ rows: rows.map((x) => ({ ...x.r, clientName: x.clientName, clientPhone: x.clientPhone, decidedByName: x.decidedByName, plan: { nameAr: x.plan.nameAr, nameEn: x.plan.nameEn, monthlyFee: x.plan.monthlyFee, currency: x.plan.currency, includedItems: x.plan.includedItems, discountPct: x.plan.discountPct, discountAmount: x.plan.discountAmount } })) });
  }),
);

requestsRouter.post(
  "/subscriptions/:id/accept",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const out = db.transaction((tx) => {
      const r = acceptSubscriptionRequest(tx, id, req.user!.id);
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "subscription", entityId: r.subscription.id, after: { client: r.request.clientId, plan: r.request.planId, fromRequest: id, end: r.subscription.endDate } });
      return r.subscription;
    });
    res.json(out);
  }),
);

requestsRouter.post(
  "/subscriptions/:id/decline",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const { reason } = parse(z.object({ reason: z.string().trim().min(2).max(200) }), req.body);
    db.transaction((tx) => {
      declineSubscriptionRequest(tx, id, req.user!.id, reason);
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "subscription_request", entityId: id, after: { status: "declined", reason } });
    });
    res.json({ ok: true });
  }),
);

/* ---------- the staff bell ---------- */
export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);
notificationsRouter.get(
  "/",
  h((req, res) => res.json({ rows: listNotifications(db, { userId: req.user!.id }), unread: unreadCount(db, { userId: req.user!.id }) })),
);
notificationsRouter.get(
  "/unread-count",
  h((req, res) => res.json({ unread: unreadCount(db, { userId: req.user!.id }) })),
);
notificationsRouter.post(
  "/read",
  h((req, res) => {
    const { ids } = parse(z.object({ ids: z.array(z.string()).max(200).default([]) }), req.body ?? {});
    markRead(db, { userId: req.user!.id }, ids);
    res.json({ ok: true });
  }),
);
