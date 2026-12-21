import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { categories, clientAccounts, clientPrices, clientSessions, clients, optionGroupLinks, optionGroups, options, orderLines, orderReports, orderRequests, orders, priceListItems, products, signupRequests, subscriptionPlans, subscriptionRequests, subscriptions } from "../db/schema.js";
import { checkLoginLock, checkPassword, clearLoginFailures, hashPassword, recordLoginFailure } from "../lib/auth.js";
import { createClientSession, destroyClientSession, loadClient, requireClient } from "../lib/clientAuth.js";
import { localDate, saleCurrency } from "../lib/biz.js";
import { getSetting } from "../lib/settings.js";
import { moneyDisplay } from "../services/fx.js";
import { h, HttpError, newId, notFound, nowIso, parse } from "../lib/util.js";
import { loyaltyStatus, subscriptionStatus } from "../services/clients.js";
import { clientBalanceUsd, payToQrs } from "../services/money.js";
import { listNotifications, markRead, markReadFor, notifyStaff, unreadCount } from "../services/notifications.js";
import { assertOrderQtys } from "../services/orders.js";
import { openRules } from "../services/promotions.js";
import { approveQuote, createOrderReport, createOrderRequest, createSubscriptionRequest, deliveryPersonOf, editOrderRequest, editStateOf, giftsOf, orderAsLines, orderGifts, portalQuote, quoteOf, rejectQuote, showsPrices } from "../services/portal.js";
import { giftsSchema, receiptOf } from "./orders.js";

/**
 * The client portal API. Every query is scoped by req.portalClient.clientId taken from the
 * session cookie; ids in the URL are only ever looked up together with it.
 */
export const portalRouter = Router();

const lockKey = (username: string) => `client:${username.toLowerCase()}`;

portalRouter.post(
  "/login",
  h((req, res) => {
    const { username, password } = parse(z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(100) }), req.body);
    checkLoginLock(lockKey(username), req.ip);
    const a = db.select().from(clientAccounts).where(and(eq(clientAccounts.username, username.toLowerCase()), isNull(clientAccounts.deletedAt))).get();
    if (!a || !checkPassword(password, a.passwordHash)) {
      recordLoginFailure(lockKey(username), req.ip);
      throw new HttpError(401, "wrong_credentials", "The username or password is wrong.");
    }
    const client = loadClient(a.id);
    if (!client) throw new HttpError(403, "account_inactive", "This account is stopped. Contact the shop.");
    clearLoginFailures(lockKey(username));
    db.update(clientAccounts).set({ lastLoginAt: nowIso() }).where(eq(clientAccounts.id, a.id)).run();
    createClientSession(res, a.id);
    res.json({ client });
  }),
);

portalRouter.post(
  "/logout",
  h((req, res) => {
    destroyClientSession(req, res);
    res.json({ ok: true });
  }),
);

/** The shop's WhatsApp number (digits, with country code) for "request an account" and support. */
export function shopWhatsapp() {
  const fromMenu = getSetting("publicMenu").whatsapp.replace(/\D/g, "");
  if (fromMenu.length >= 8) return fromMenu;
  const phone = getSetting("business").phone.replace(/\D/g, "");
  return phone.length >= 8 ? phone : "";
}

/** Public: business name and logo for the login screen. */
portalRouter.get(
  "/info",
  h((_req, res) => {
    const b = getSetting("business");
    res.json({ business: { nameAr: b.nameAr, nameEn: b.nameEn, logo: b.logo }, whatsapp: shopWhatsapp(), display: moneyDisplay() });
  }),
);

/* ---------- "Request an account" (public) ---------- */

/** A few requests per address per hour is plenty for a real person; more is someone flooding the form. */
const signupHits = new Map<string, number[]>();
const SIGNUP_LIMIT = 5;
const HOUR = 60 * 60 * 1000;
function assertSignupRate(ip: string) {
  const now = Date.now();
  const recent = (signupHits.get(ip) ?? []).filter((t) => now - t < HOUR);
  if (recent.length >= SIGNUP_LIMIT) throw new HttpError(429, "too_many", "Too many requests. Message the shop on WhatsApp instead.");
  recent.push(now);
  signupHits.set(ip, recent);
  if (signupHits.size > 5000) signupHits.clear();
}

const signupSchema = z.object({
  type: z.enum(["business", "individual"]).default("business"),
  name: z.string().trim().min(2).max(80),
  businessName: z.string().trim().max(80).default(""),
  phone: z
    .string()
    .trim()
    .max(30)
    .refine((v) => v.replace(/\D/g, "").length >= 8 && v.replace(/\D/g, "").length <= 15, "invalid_phone"),
  area: z.string().trim().max(120).default(""),
  note: z.string().trim().max(300).default(""),
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
  language: z.enum(["ar", "en"]).default("ar"),
  /** Hidden field people never see; only bots fill it in. */
  website: z.string().max(200).default(""),
});

portalRouter.post(
  "/signup",
  h((req, res) => {
    const b = parse(signupSchema, req.body);
    const whatsapp = shopWhatsapp();
    if (b.website) return void res.status(201).json({ ok: true, whatsapp });
    assertSignupRate(req.ip ?? "");
    const phoneDigits = b.phone.replace(/\D/g, "").replace(/^0+/, "");
    const row = { type: b.type, name: b.name, businessName: b.type === "business" ? b.businessName : "", phone: b.phone, phoneDigits, area: b.area, note: b.note, lat: b.lat, lng: b.lng, language: b.language };
    db.transaction((tx) => {
      // Sending again from the same number updates the waiting request instead of adding a second one.
      // "0944 123 456" and "+963 944 123 456" are one number: compare the last 8 digits.
      const tail = phoneDigits.slice(-8);
      const waiting = tx
        .select({ id: signupRequests.id, phoneDigits: signupRequests.phoneDigits })
        .from(signupRequests)
        .where(and(eq(signupRequests.status, "pending"), isNull(signupRequests.deletedAt)))
        .all()
        .find((w) => w.phoneDigits.slice(-8) === tail);
      const id = waiting?.id ?? newId();
      if (waiting) tx.update(signupRequests).set({ ...row, updatedAt: nowIso() }).where(eq(signupRequests.id, id)).run();
      else tx.insert(signupRequests).values({ id, ...row }).run();
      const who = row.businessName ? `${row.businessName} (${row.name})` : row.name;
      notifyStaff(tx, {
        kind: "signup_request",
        titleAr: `✨ طلب حساب جديد: ${who}`,
        titleEn: `✨ New account request: ${who}`,
        bodyAr: `${b.phone}${b.area ? ` · ${b.area}` : ""} · اعمله اسم مستخدم وكلمة مرور`,
        bodyEn: `${b.phone}${b.area ? ` · ${b.area}` : ""} · make their username and password`,
        link: `/clients?signup=${id}`,
        refId: id,
      });
    });
    res.status(201).json({ ok: true, whatsapp });
  }),
);

portalRouter.use(requireClient);

portalRouter.get(
  "/me",
  h((req, res) => res.json({ client: req.portalClient })),
);

portalRouter.put(
  "/me/language",
  h((req, res) => {
    const { language } = parse(z.object({ language: z.enum(["ar", "en"]) }), req.body);
    db.update(clients).set({ receiptLanguage: language, updatedAt: nowIso(), syncedAt: null }).where(eq(clients.id, req.portalClient!.clientId)).run();
    res.json({ client: loadClient(req.portalClient!.accountId) });
  }),
);

/** The shop sets each client's password; clients can't change it themselves (they ask the shop). */
portalRouter.put(
  "/me/password",
  h(() => {
    throw new HttpError(403, "password_by_shop", "Your password is set by the shop. Contact them to change it.");
  }),
);

type EditState = ReturnType<ReturnType<typeof editStateOf>>;
const requestOut = (r: typeof orderRequests.$inferSelect, order: typeof orders.$inferSelect | null | undefined, edit: EditState) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  fulfilment: r.fulfilment,
  paymentChoice: r.paymentChoice,
  note: r.note,
  quotedTotal: r.quotedTotal,
  currency: r.currency,
  itemsCount: r.itemsCount,
  declineReason: r.declineReason,
  decidedAt: r.decidedAt,
  createdAt: r.createdAt,
  needsPrice: r.needsPrice,
  quotedAt: r.quotedAt,
  approvedAt: r.approvedAt,
  clientReply: r.clientReply,
  order: order ? { id: order.id, number: order.number, status: order.status, total: order.total, currency: order.currency, paymentStatus: order.paymentStatus, updatedAt: order.updatedAt } : null,
  ...edit,
});

const ordersById = (ids: (string | null)[]) => {
  const list = ids.filter((x): x is string => !!x);
  return new Map((list.length ? db.select().from(orders).where(inArray(orders.id, list)).all() : []).map((o) => [o.id, o]));
};

const myRequests = (clientId: string, limit: number) => {
  const rows = db.select().from(orderRequests).where(and(eq(orderRequests.clientId, clientId), isNull(orderRequests.deletedAt))).orderBy(desc(orderRequests.number)).limit(limit).all();
  const byId = ordersById(rows.map((r) => r.orderId));
  const edit = editStateOf(db, clientId, rows);
  return rows.map((r) => requestOut(r, r.orderId ? byId.get(r.orderId) : null, edit(r)));
};

const subscriptionOut = (clientId: string) => {
  const s = subscriptionStatus(db, clientId, localDate());
  if (!s) return null;
  return { planId: s.planId, nameAr: s.plan.nameAr, nameEn: s.plan.nameEn, monthlyFee: s.plan.monthlyFee, currency: s.plan.currency, discountPct: s.plan.discountPct, discountAmount: s.plan.discountAmount, includedItems: s.plan.includedItems, usedIncluded: s.usedIncluded, availableIncluded: s.availableIncluded, startDate: s.startDate, endDate: s.endDate, autoRenew: s.autoRenew };
};

/** The automatic offers open for this client right now, in plain numbers: the "today's offers" card and the menu. */
portalRouter.get(
  "/offers",
  h((req, res) => {
    const clientId = req.portalClient!.clientId;
    if (!showsPrices(db, clientId)) return res.json({ rows: [] });
    const c = db.select({ id: clients.id, tagId: clients.tagId, tierId: clients.tierId }).from(clients).where(eq(clients.id, clientId)).get();
    const rules = openRules(db, { client: c ? { id: c.id, tagId: c.tagId ?? null, tierId: c.tierId ?? null } : null, channel: "portal", at: new Date() });
    const ids = (v: string): string[] => {
      try {
        const x = JSON.parse(v);
        return Array.isArray(x) ? x : [];
      } catch {
        return [];
      }
    };
    const want = [...new Set(rules.flatMap((r) => [...ids(r.giftProductIdsJson), ...ids(r.productIdsJson)]))];
    const names = new Map((want.length ? db.select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn, active: products.active }).from(products).where(and(inArray(products.id, want), isNull(products.deletedAt))).all() : []).filter((p) => p.active).map((p) => [p.id, { id: p.id, nameAr: p.nameAr, nameEn: p.nameEn }]));
    const catIds = [...new Set(rules.flatMap((r) => ids(r.categoryIdsJson)))];
    const cats = new Map((catIds.length ? db.select({ id: categories.id, nameAr: categories.nameAr, nameEn: categories.nameEn }).from(categories).where(inArray(categories.id, catIds)).all() : []).map((x) => [x.id, x]));
    res.json({
      rows: rules
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          nameAr: r.nameAr,
          nameEn: r.nameEn,
          trigger: r.trigger,
          minQty: r.minQty,
          minAmount: r.minAmount,
          currency: r.currency,
          amountPerPiece: r.amountPerPiece,
          pct: r.pct,
          amountOff: r.amountOff,
          repeat: r.repeat,
          giftQty: r.giftQty,
          giftMode: r.giftMode,
          gifts: ids(r.giftProductIdsJson).map((id) => names.get(id)).filter(Boolean),
          products: ids(r.productIdsJson).map((id) => names.get(id)).filter(Boolean),
          categories: ids(r.categoryIdsJson).map((id) => cats.get(id)).filter(Boolean),
          endDate: r.endDate,
          days: ids(r.daysJson),
          fromTime: r.fromTime,
          toTime: r.toTime,
          firstOrder: r.audience === "first_order",
          once: r.limitPer,
        }))
        .filter((r) => r.kind !== "gift" || r.gifts.length),
    });
  }),
);

portalRouter.get(
  "/home",
  h((req, res) => {
    const clientId = req.portalClient!.clientId;
    const loy = loyaltyStatus(db, clientId, localDate());
    const month = localDate().slice(0, 7);
    const monthOrders = db
      .select({ n: orders.id, items: orders.itemsCount, totalUsd: orders.totalUsd, status: orders.status, date: orders.businessDate })
      .from(orders)
      .where(and(eq(orders.clientId, clientId), isNull(orders.deletedAt)))
      .all()
      .filter((o) => o.status !== "cancelled" && o.date.startsWith(month));
    res.json({
      client: req.portalClient,
      balanceUsd: clientBalanceUsd(db, clientId),
      currency: saleCurrency(),
      subscription: subscriptionOut(clientId),
      pendingSubscriptionRequest: !!db.select({ id: subscriptionRequests.id }).from(subscriptionRequests).where(and(eq(subscriptionRequests.clientId, clientId), eq(subscriptionRequests.status, "pending"))).get(),
      loyalty: { enabled: loy.enabled, buyQty: loy.buyQty, freeQty: loy.freeQty, progress: loy.progress, available: loy.available },
      month: { orders: monthOrders.length, items: monthOrders.reduce((s, o) => s + o.items, 0) },
      requests: myRequests(clientId, 5),
      unread: unreadCount(db, { clientId }),
      showPrices: showsPrices(db, clientId),
      payQrs: payToQrs(db),
      quotesWaiting: db
        .select({ id: orderRequests.id, number: orderRequests.number, total: orderRequests.quotedTotal, currency: orderRequests.currency, itemsCount: orderRequests.itemsCount })
        .from(orderRequests)
        .where(and(eq(orderRequests.clientId, clientId), eq(orderRequests.status, "quoted"), isNull(orderRequests.deletedAt)))
        .orderBy(desc(orderRequests.number))
        .all(),
    });
  }),
);

/** The menu with this client's own prices (special price → price list → menu). No costs. */
portalRouter.get(
  "/menu",
  h((req, res) => {
    const c = db.select().from(clients).where(eq(clients.id, req.portalClient!.clientId)).get()!;
    // A client the shop prices by hand never receives a price: not in the page, not in the data.
    const showPrices = showsPrices(db, c.id);
    const cats = db.select().from(categories).where(and(isNull(categories.deletedAt), eq(categories.active, true))).orderBy(asc(categories.sort), asc(categories.nameEn)).all();
    const prods = db.select().from(products).where(and(isNull(products.deletedAt), eq(products.active, true))).orderBy(asc(products.sort), asc(products.nameEn)).all();
    const listPrices = c.priceListId ? db.select().from(priceListItems).where(and(eq(priceListItems.listId, c.priceListId), isNull(priceListItems.deletedAt))).all() : [];
    const own = db.select().from(clientPrices).where(and(eq(clientPrices.clientId, c.id), isNull(clientPrices.deletedAt))).all();
    const links = db.select().from(optionGroupLinks).where(isNull(optionGroupLinks.deletedAt)).all();
    const groupIds = [...new Set(links.map((l) => l.groupId))];
    const groups = groupIds.length ? db.select().from(optionGroups).where(and(inArray(optionGroups.id, groupIds), isNull(optionGroups.deletedAt))).orderBy(asc(optionGroups.sort)).all() : [];
    const opts = groupIds.length ? db.select().from(options).where(and(inArray(options.groupId, groupIds), isNull(options.deletedAt), eq(options.active, true))).orderBy(asc(options.sort)).all() : [];
    res.json({
      categories: cats.filter((cat) => prods.some((p) => p.categoryId === cat.id)).map((cat) => ({ id: cat.id, nameAr: cat.nameAr, nameEn: cat.nameEn })),
      products: prods.map((p) => {
        const sp = own.find((x) => x.productId === p.id) ?? listPrices.find((x) => x.productId === p.id);
        return {
          id: p.id,
          categoryId: p.categoryId,
          nameAr: p.nameAr,
          nameEn: p.nameEn,
          allergens: p.allergens,
          price: showPrices ? (sp?.price ?? p.price) : null,
          currency: sp?.currency ?? p.currency,
          special: showPrices && !!sp,
          photo: p.photo ? `/api/portal/products/${p.id}/photo` : "",
          groupIds: [...new Set(links.filter((l) => l.productId === p.id || l.categoryId === p.categoryId).map((l) => l.groupId))].filter((g) => groups.some((x) => x.id === g)),
        };
      }),
      groups: groups.map((g) => ({
        id: g.id,
        nameAr: g.nameAr,
        nameEn: g.nameEn,
        minSelect: g.minSelect,
        maxSelect: g.maxSelect,
        options: opts.filter((o) => o.groupId === g.id).map((o) => ({ id: o.id, nameAr: o.nameAr, nameEn: o.nameEn, priceDelta: showPrices ? o.priceDelta : 0, currency: o.currency })),
      })),
      showPrices,
      deliveryFee: showPrices ? getSetting("orders").defaultDeliveryFee : 0,
      currency: saleCurrency(),
    });
  }),
);

portalRouter.get(
  "/products/:id/photo",
  h((req, res) => {
    const p = db.select({ photo: products.photo }).from(products).where(and(eq(products.id, String(req.params.id)), eq(products.active, true), isNull(products.deletedAt))).get();
    const m = p?.photo.match(/^data:(image\/(?:png|jpeg|webp|gif));base64,(.*)$/);
    if (!m) throw notFound("photo");
    res.setHeader("Content-Type", m[1]!);
    res.setHeader("Cache-Control", "max-age=300");
    res.send(Buffer.from(m[2]!, "base64"));
  }),
);

const linesSchema = z.array(z.object({ productId: z.string(), qty: z.number().int().min(1).max(1000), optionIds: z.array(z.string()).max(20).default([]) })).max(80);
const quoteSchema = z.object({ fulfilment: z.enum(["pickup", "delivery"]).default("pickup"), lines: linesSchema, gifts: giftsSchema });

portalRouter.post(
  "/quote",
  h((req, res) => {
    const body = parse(quoteSchema, req.body);
    if (!body.lines.length) return res.json({ empty: true });
    assertOrderQtys(body.lines);
    if (!showsPrices(db, req.portalClient!.clientId)) return res.json({ hidden: true });
    res.json(db.transaction((tx) => portalQuote(tx, req.portalClient!.clientId, body)));
  }),
);

portalRouter.post(
  "/order-requests",
  h((req, res) => {
    const body = parse(quoteSchema.extend({ paymentChoice: z.enum(["on_account", "on_delivery"]), note: z.string().trim().max(250).default("") }), req.body);
    assertOrderQtys(body.lines);
    const out = db.transaction((tx) => createOrderRequest(tx, req.portalClient!.clientId, body));
    res.status(201).json(out);
  }),
);

portalRouter.get(
  "/order-requests",
  h((req, res) => res.json({ rows: myRequests(req.portalClient!.clientId, 100) })),
);

const ownRequest = (clientId: string, id: string) => {
  const r = db.select().from(orderRequests).where(and(eq(orderRequests.id, id), eq(orderRequests.clientId, clientId), isNull(orderRequests.deletedAt))).get();
  if (!r) throw notFound("request");
  return r;
};

portalRouter.get(
  "/order-requests/:id",
  h((req, res) => {
    const r = ownRequest(req.portalClient!.clientId, String(req.params.id));
    // The client is looking at this order now: its notifications are read (the bell and the pop-up stop asking).
    markReadFor(db, { clientId: req.portalClient!.clientId }, r.id);
    const order = r.orderId ? (db.select().from(orders).where(eq(orders.id, r.orderId)).get() ?? null) : null;
    // Accepted → the real invoice lines; otherwise price the request as it would be now.
    let lines: { nameAr: string; nameEn: string; qty: number; freeQty: number; unitPrice: number; lineTotal: number; options: { nameAr: string; nameEn: string }[]; gift?: boolean }[] = [];
    let totals: { subtotal: number; discount: number; taxTotal: number; deliveryFee: number; total: number; currency: string } | null = null;
    if (order) {
      lines = db.select().from(orderLines).where(eq(orderLines.orderId, order.id)).all().map((l) => ({ nameAr: l.nameAr, nameEn: l.nameEn, qty: l.qty, freeQty: l.freeQty, unitPrice: l.unitPrice, lineTotal: l.lineTotal, options: JSON.parse(l.optionsJson), gift: l.discountRule.startsWith("gift:") }));
      totals = { subtotal: order.subtotal, discount: order.discount, taxTotal: order.taxTotal, deliveryFee: order.deliveryFee, total: order.total, currency: order.currency };
    } else if (quoteOf(r) && (r.status === "quoted" || r.status === "approved")) {
      const q = quoteOf(r)!;
      lines = q.lines.map((l) => ({ nameAr: l.nameAr, nameEn: l.nameEn, qty: l.qty, freeQty: 0, unitPrice: l.unitPrice, lineTotal: l.lineTotal, options: l.options.map((o) => ({ nameAr: o.nameAr, nameEn: o.nameEn })) }));
      totals = { subtotal: q.subtotal, discount: 0, taxTotal: q.taxTotal, deliveryFee: q.deliveryFee, total: q.total, currency: q.currency };
    } else {
      const raw = JSON.parse(r.linesJson) as { productId: string; qty: number; optionIds: string[] }[];
      const names = new Map(db.select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn }).from(products).where(inArray(products.id, raw.map((l) => l.productId).concat(["-"]))).all().map((p) => [p.id, p]));
      const optNames = new Map(db.select({ id: options.id, nameAr: options.nameAr, nameEn: options.nameEn }).from(options).where(inArray(options.id, raw.flatMap((l) => l.optionIds).concat(["-"]))).all().map((o) => [o.id, o]));
      lines = raw.map((l) => ({ nameAr: names.get(l.productId)?.nameAr ?? "—", nameEn: names.get(l.productId)?.nameEn ?? "—", qty: l.qty, freeQty: 0, unitPrice: 0, lineTotal: 0, options: l.optionIds.map((o) => optNames.get(o) ?? { nameAr: "", nameEn: "" }) }));
      // Gift pieces the client picked: shown as free lines.
      const gifts = giftsOf(r);
      const giftNames = new Map(db.select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn }).from(products).where(inArray(products.id, gifts.map((g) => g.productId).concat(["-"]))).all().map((p) => [p.id, p]));
      for (const g of gifts) lines.push({ nameAr: giftNames.get(g.productId)?.nameAr ?? "—", nameEn: giftNames.get(g.productId)?.nameEn ?? "—", qty: g.qty, freeQty: g.qty, unitPrice: 0, lineTotal: 0, options: [], gift: true });
    }
    const reports = db
      .select({ id: orderReports.id, category: orderReports.category, message: orderReports.message, status: orderReports.status, reply: orderReports.reply, createdAt: orderReports.createdAt, resolvedAt: orderReports.resolvedAt })
      .from(orderReports)
      .where(and(eq(orderReports.requestId, r.id), isNull(orderReports.deletedAt)))
      .orderBy(desc(orderReports.createdAt))
      .all();
    const taxes = !order && (r.status === "quoted" || r.status === "approved") ? (quoteOf(r)?.taxes ?? []) : [];
    res.json({ request: { ...requestOut(r, order, editStateOf(db, req.portalClient!.clientId, [r])(r)), lines, totals, taxes, delivery: deliveryPersonOf(db, r.orderId), reports } });
  }),
);

/** What the client starts from when changing this request: its cart now (or the invoice's, once it is an order). */
portalRouter.get(
  "/order-requests/:id/edit-draft",
  h((req, res) => {
    const clientId = req.portalClient!.clientId;
    const r = ownRequest(clientId, String(req.params.id));
    const state = editStateOf(db, clientId, [r])(r);
    if (!state.editable) throw new HttpError(409, "not_editable", "This order can't be changed any more.");
    const order = state.editable === "order" && r.orderId ? db.select().from(orders).where(eq(orders.id, r.orderId)).get() : null;
    res.json({
      mode: state.editable,
      number: r.number,
      orderNumber: order?.number ?? state.editOf?.number ?? null,
      fulfilment: order?.fulfilment ?? r.fulfilment,
      paymentChoice: r.paymentChoice,
      note: r.note,
      lines: order ? orderAsLines(db, order.id) : JSON.parse(r.linesJson),
      gifts: order ? orderGifts(db, order.id) : giftsOf(r),
    });
  }),
);

/** The client changes a waiting request, or asks to change an order already made (staff accept or decline). */
portalRouter.put(
  "/order-requests/:id",
  h((req, res) => {
    const body = parse(quoteSchema.extend({ paymentChoice: z.enum(["on_account", "on_delivery"]), note: z.string().trim().max(250).default("") }), req.body);
    assertOrderQtys(body.lines);
    const id = ownRequest(req.portalClient!.clientId, String(req.params.id)).id;
    res.json(db.transaction((tx) => editOrderRequest(tx, req.portalClient!.clientId, id, body)));
  }),
);

/** The client tells the shop something went wrong with this order: it rings on every staff bell. */
portalRouter.post(
  "/order-requests/:id/reports",
  h((req, res) => {
    const body = parse(z.object({ category: z.enum(["late", "missing", "wrong", "quality", "payment", "other"]), message: z.string().trim().min(3).max(500) }), req.body);
    res.status(201).json(db.transaction((tx) => createOrderReport(tx, req.portalClient!.clientId, String(req.params.id), body)));
  }),
);

/** The client approves the prices the shop sent: the order is placed straight away. */
portalRouter.post(
  "/order-requests/:id/approve",
  h((req, res) => {
    const id = ownRequest(req.portalClient!.clientId, String(req.params.id)).id;
    res.json(db.transaction((tx) => approveQuote(tx, req.portalClient!.clientId, id)));
  }),
);

portalRouter.post(
  "/order-requests/:id/reject-prices",
  h((req, res) => {
    const { reason } = parse(z.object({ reason: z.string().trim().max(250).default("") }), req.body ?? {});
    const id = ownRequest(req.portalClient!.clientId, String(req.params.id)).id;
    db.transaction((tx) => rejectQuote(tx, req.portalClient!.clientId, id, reason));
    res.json({ ok: true });
  }),
);

portalRouter.post(
  "/order-requests/:id/cancel",
  h((req, res) => {
    const r = ownRequest(req.portalClient!.clientId, String(req.params.id));
    if (r.status !== "pending" && r.status !== "quoted") throw new HttpError(409, "not_pending", "Only a request still waiting can be cancelled.");
    db.update(orderRequests).set({ status: "cancelled", updatedAt: nowIso(), syncedAt: null }).where(eq(orderRequests.id, r.id)).run();
    res.json({ ok: true });
  }),
);

portalRouter.get(
  "/orders/:id/receipt",
  h((req, res) => {
    const o = db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, String(req.params.id)), eq(orders.clientId, req.portalClient!.clientId))).get();
    if (!o) throw notFound("order");
    const r = receiptOf(o.id);
    res.json({ receipt: { ...r, order: { ...r.order, costUsd: undefined, userName: undefined } } });
  }),
);

/* ---------- subscription ---------- */
portalRouter.get(
  "/subscription",
  h((req, res) => {
    const clientId = req.portalClient!.clientId;
    const plans = db.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.active, true), isNull(subscriptionPlans.deletedAt))).orderBy(asc(subscriptionPlans.monthlyFee)).all();
    const reqs = db.select().from(subscriptionRequests).where(and(eq(subscriptionRequests.clientId, clientId), isNull(subscriptionRequests.deletedAt))).orderBy(desc(subscriptionRequests.createdAt)).limit(10).all();
    const history = db
      .select({ s: subscriptions, nameAr: subscriptionPlans.nameAr, nameEn: subscriptionPlans.nameEn })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(and(eq(subscriptions.clientId, clientId), isNull(subscriptions.deletedAt)))
      .orderBy(desc(subscriptions.startDate))
      .limit(12)
      .all();
    res.json({
      current: subscriptionOut(clientId),
      plans: plans.map((p) => ({ id: p.id, nameAr: p.nameAr, nameEn: p.nameEn, monthlyFee: p.monthlyFee, currency: p.currency, discountPct: p.discountPct, discountAmount: p.discountAmount, includedItems: p.includedItems })),
      requests: reqs.map((r) => ({ id: r.id, planId: r.planId, status: r.status, declineReason: r.declineReason, createdAt: r.createdAt, decidedAt: r.decidedAt })),
      history: history.map((x) => ({ id: x.s.id, nameAr: x.nameAr, nameEn: x.nameEn, startDate: x.s.startDate, endDate: x.s.endDate, status: x.s.status })),
    });
  }),
);

portalRouter.post(
  "/subscription-requests",
  h((req, res) => {
    const body = parse(z.object({ planId: z.string(), note: z.string().trim().max(250).default("") }), req.body);
    res.status(201).json(db.transaction((tx) => createSubscriptionRequest(tx, req.portalClient!.clientId, body)));
  }),
);

portalRouter.post(
  "/subscription-requests/:id/cancel",
  h((req, res) => {
    const r = db.select().from(subscriptionRequests).where(and(eq(subscriptionRequests.id, String(req.params.id)), eq(subscriptionRequests.clientId, req.portalClient!.clientId))).get();
    if (!r) throw notFound("request");
    if (r.status !== "pending") throw new HttpError(409, "not_pending", "Only a request still waiting can be cancelled.");
    db.update(subscriptionRequests).set({ status: "cancelled", updatedAt: nowIso(), syncedAt: null }).where(eq(subscriptionRequests.id, r.id)).run();
    res.json({ ok: true });
  }),
);

/* ---------- notifications ---------- */
portalRouter.get(
  "/notifications",
  h((req, res) => res.json({ rows: listNotifications(db, { clientId: req.portalClient!.clientId }), unread: unreadCount(db, { clientId: req.portalClient!.clientId }) })),
);
portalRouter.get(
  "/notifications/unread-count",
  h((req, res) => res.json({ unread: unreadCount(db, { clientId: req.portalClient!.clientId }) })),
);
portalRouter.post(
  "/notifications/read",
  h((req, res) => {
    const { ids } = parse(z.object({ ids: z.array(z.string()).max(200).default([]) }), req.body ?? {});
    markRead(db, { clientId: req.portalClient!.clientId }, ids);
    res.json({ ok: true });
  }),
);
