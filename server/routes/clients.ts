import { and, asc, count, desc, eq, gte, isNull, lt, lte, max, ne, sql } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { categories, clientAccounts, clientMoves, clientSessions, clientPrices, clientTiers, clients, consignments, discountRules, employees, lookups, orderLines, orders, payments, priceListItems, priceLists, products, recurringOrders, returns, salesCalls, signupRequests, subscriptionPlans, subscriptions, users } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { readInvoiceTemplate } from "../../shared/invoiceTemplate.js";
import { MAP_HOSTS, parseLatLng } from "../../shared/maps.js";
import { can, hashPassword, requireAnyPerm, requirePerm } from "../lib/auth.js";
import { generatePassword, suggestUsername } from "../lib/clientAuth.js";
import { addMonths, assertDayOpen, localDate, monthStart, rateFor, round4, toUsd, type Q } from "../lib/biz.js";
import { crudRouter } from "../lib/crud.js";
import { h, HttpError, newId, notFound, nowIso, parse } from "../lib/util.js";
import { loyaltyStatus, startSubscription, subscriptionStatus } from "../services/clients.js";
import { addBoxMove, addClientMove, clientBalanceUsd, getMethod } from "../services/money.js";
import { assertOrderQtys } from "../services/orders.js";
import { clientAging } from "../services/wholesale.js";
import { getSetting } from "../lib/settings.js";
import { accountOf } from "../services/portal.js";

export const clientsRouter = Router();
const names = { nameAr: z.string().trim().min(1).max(60), nameEn: z.string().trim().min(1).max(60) };

/* ---------- automatic offers: per piece, off the order, gift pieces (see services/promotions.ts) ---------- */
const idList = z.array(z.string().min(1).max(64)).max(200).default([]);
const hhmm = z.union([z.literal(""), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 14:30.")]).default("");
const day = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date.")]).default("");
const ruleSchema = z
  .object({
    ...names,
    kind: z.enum(["per_piece", "order_off", "gift"]).default("per_piece"),
    trigger: z.enum(["pieces", "amount"]).default("pieces"),
    minQty: z.number().int().min(0).max(100000).default(0),
    minAmount: z.number().min(0).max(1e10).default(0),
    amountPerPiece: z.number().min(0).max(100000000).default(0),
    pct: z.number().min(0).max(100).default(0),
    amountOff: z.number().min(0).max(1e10).default(0),
    currency: z.enum(["USD", "SYP"]),
    productIds: idList,
    categoryIds: idList,
    giftQty: z.number().int().min(0).max(1000).default(0),
    giftMode: z.enum(["client", "staff", "fixed"]).default("client"),
    giftProductIds: idList,
    repeat: z.boolean().default(false),
    startDate: day,
    endDate: day,
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    fromTime: hhmm,
    toTime: hhmm,
    audience: z.enum(["all", "first_order", "tags", "tiers"]).default("all"),
    audienceIds: idList,
    limitPer: z.enum(["none", "once", "day", "week", "month"]).default("none"),
    maxUses: z.number().int().min(0).max(1000000).default(0),
    stacks: z.boolean().default(true),
    appliesTo: z.enum(["all", "portal", "staff"]).default("all"),
    active: z.boolean().default(true),
  })
  .superRefine((b, ctx) => {
    const bad = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    if (b.trigger === "pieces" && b.minQty < (b.kind === "per_piece" ? 2 : 1)) bad("minQty", b.kind === "per_piece" ? "At least 2 pieces." : "At least 1 piece.");
    if (b.trigger === "amount" && !(b.minAmount > 0)) bad("minAmount", "Type the order amount.");
    if (b.kind === "per_piece" && !(b.amountPerPiece > 0)) bad("amountPerPiece", "Type the discount on each piece.");
    if (b.kind === "order_off" && !(b.pct > 0) && !(b.amountOff > 0)) bad("pct", "Type a percentage or an amount.");
    if (b.kind === "gift") {
      if (b.giftQty < 1) bad("giftQty", "How many free pieces?");
      if (!b.giftProductIds.length) bad("giftProductIds", "Choose the gift products.");
      if (b.giftMode === "fixed" && b.giftProductIds.length !== 1) bad("giftProductIds", "A fixed gift is one product.");
    }
    if (b.startDate && b.endDate && b.endDate < b.startDate) bad("endDate", "The end is before the start.");
    if ((b.audience === "tags" || b.audience === "tiers") && !b.audienceIds.length) bad("audienceIds", "Choose who gets it.");
  })
  .transform(({ productIds, categoryIds, giftProductIds, days, audienceIds, ...b }) => ({
    ...b,
    productIdsJson: JSON.stringify(productIds),
    categoryIdsJson: JSON.stringify(categoryIds),
    giftProductIdsJson: JSON.stringify(b.kind === "gift" ? giftProductIds : []),
    daysJson: JSON.stringify([...new Set(days)].sort()),
    audienceIdsJson: JSON.stringify(b.audience === "tags" || b.audience === "tiers" ? audienceIds : []),
  }));
const jsonList = (v: string) => {
  try {
    const x = JSON.parse(v);
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
};
/** A rule as the settings page uses it: lists instead of the stored JSON. */
const ruleOut = ({ productIdsJson, categoryIdsJson, giftProductIdsJson, daysJson, audienceIdsJson, ...r }: typeof discountRules.$inferSelect) => ({
  ...r,
  productIds: jsonList(productIdsJson),
  categoryIds: jsonList(categoryIdsJson),
  giftProductIds: jsonList(giftProductIdsJson),
  days: jsonList(daysJson),
  audienceIds: jsonList(audienceIdsJson),
});

/** How each offer did between two dates: orders, money off, gift pieces and what they cost. */
clientsRouter.get(
  "/discount-rules/report",
  requirePerm("clients", "view"),
  h((req, res) => {
    const q = parse(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }), req.query);
    const rows = db.all<{ ruleId: string; nameAr: string; nameEn: string; kind: string; orders: number; clients: number; amountUsd: number; giftQty: number; giftValueUsd: number; salesUsd: number }>(sql`
      select p.rule_id as ruleId, max(p.name_ar) as nameAr, max(p.name_en) as nameEn, max(p.kind) as kind,
        count(distinct p.order_id) as orders, count(distinct p.client_id) as clients,
        coalesce(sum(p.amount_usd), 0) as amountUsd, coalesce(sum(p.gift_qty), 0) as giftQty,
        coalesce(sum(case when o.currency = 'USD' then p.gift_value else p.gift_value / nullif(o.fx_rate, 0) end), 0) as giftValueUsd,
        coalesce(sum(o.total_usd), 0) as salesUsd
      from order_promotions p join orders o on o.id = p.order_id
      where p.deleted_at is null and o.deleted_at is null and o.status != 'cancelled' and p.business_date between ${q.from} and ${q.to}
      group by p.rule_id order by orders desc`);
    // What the gift pieces cost the shop to make (recipe cost at the time of the order).
    const costs = db.all<{ ruleId: string; costUsd: number }>(sql`
      select substr(l.discount_rule, 6) as ruleId, coalesce(sum(l.unit_cost_usd * l.qty), 0) as costUsd
      from order_lines l join orders o on o.id = l.order_id
      where l.discount_rule like 'gift:%' and o.deleted_at is null and o.status != 'cancelled' and o.business_date between ${q.from} and ${q.to}
      group by l.discount_rule`);
    const costOf = new Map(costs.map((c) => [c.ruleId, c.costUsd]));
    res.json({ rows: rows.map((r) => ({ ...r, giftCostUsd: costOf.get(r.ruleId) ?? 0 })) });
  }),
);

clientsRouter.use(
  "/discount-rules",
  crudRouter({
    table: discountRules,
    module: "clients",
    entity: "discount_rule",
    schema: ruleSchema,
    map: ruleOut,
    orderBy: [asc(discountRules.minQty)],
  }),
);

/* ---------- account requests from the portal login screen ---------- */
const digitsOf = (phone: string) => phone.replace(/\D/g, "").replace(/^0+/, "");
/** Clients whose phone ends with the same 8 digits: "0944 123 456" and "+963 944 123 456" are one person. */
function phoneMatches(tx: Q, phoneDigits: string) {
  const tail = phoneDigits.slice(-8);
  if (tail.length < 8) return [];
  return tx
    .select({ id: clients.id, name: clients.name, phone: clients.phone })
    .from(clients)
    .where(isNull(clients.deletedAt))
    .all()
    .filter((c) => digitsOf(c.phone).endsWith(tail))
    .map((c) => ({ ...c, hasLogin: !!accountOf(tx, c.id) }));
}

const signupOf = (tx: Q, id: string) => {
  const r = tx.select().from(signupRequests).where(and(eq(signupRequests.id, id), isNull(signupRequests.deletedAt))).get();
  if (!r) throw notFound("account request");
  return r;
};

clientsRouter.get(
  "/signup-requests",
  requirePerm("clients", "view"),
  h((_req, res) => {
    const pending = db.select().from(signupRequests).where(and(eq(signupRequests.status, "pending"), isNull(signupRequests.deletedAt))).orderBy(desc(signupRequests.updatedAt)).all();
    const recent = db.select().from(signupRequests).where(and(ne(signupRequests.status, "pending"), isNull(signupRequests.deletedAt))).orderBy(desc(signupRequests.decidedAt)).limit(10).all();
    res.json({ rows: pending.map((r) => ({ ...r, matches: phoneMatches(db, r.phoneDigits) })), recent });
  }),
);

/** A free username to start the "create the login" dialog with; the admin types the password. */
clientsRouter.get(
  "/signup-requests/:id/suggest",
  requirePerm("clients", "create"),
  h((req, res) => {
    const r = signupOf(db, String(req.params.id));
    res.json({ username: suggestUsername(db, { name: r.businessName || r.name, phone: r.phone }) });
  }),
);

/** Makes the client (or uses an existing one with the same number) and its portal login in one go. */
clientsRouter.post(
  "/signup-requests/:id/approve",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const b = parse(
      z.object({
        clientId: z.string().nullable().default(null),
        username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/),
        password: z.string().min(6).max(100),
      }),
      req.body,
    );
    const out = db.transaction((tx) => {
      const r = signupOf(tx, id);
      if (r.status !== "pending") throw new HttpError(409, "already_decided", "This request was already handled.");
      let clientId = b.clientId;
      if (clientId) {
        if (!tx.select({ id: clients.id }).from(clients).where(and(eq(clients.id, clientId), isNull(clients.deletedAt))).get()) throw notFound("client");
      } else {
        const body = parse(clientSchema, req.body);
        clientId = newId();
        tx.insert(clients).values({ id: clientId, ...body, ...nullables(body) }).run();
        writeAudit(tx, { userId: req.user!.id, action: "create", entity: "client", entityId: clientId, after: { ...body, from: "account request" } });
      }
      const credentials = createPortalAccount(tx, clientId, req.user!.id, { username: b.username, password: b.password });
      tx.update(signupRequests).set({ status: "approved", clientId, decidedBy: req.user!.id, decidedAt: nowIso(), updatedAt: nowIso() }).where(eq(signupRequests.id, id)).run();
      return { clientId, credentials };
    });
    res.status(201).json(out);
  }),
);

clientsRouter.post(
  "/signup-requests/:id/decline",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    db.transaction((tx) => {
      const r = signupOf(tx, id);
      if (r.status !== "pending") throw new HttpError(409, "already_decided", "This request was already handled.");
      tx.update(signupRequests).set({ status: "declined", decidedBy: req.user!.id, decidedAt: nowIso(), updatedAt: nowIso() }).where(eq(signupRequests.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "signup_request", entityId: id, after: { status: "declined", name: r.name, phone: r.phone } });
    });
    res.json({ ok: true });
  }),
);

/* ---------- price lists (distributor, big shop, small shop…) ---------- */
clientsRouter.use(
  "/price-lists",
  crudRouter({
    table: priceLists,
    module: "clients",
    entity: "price_list",
    schema: z.object({ ...names, active: z.boolean().default(true) }),
    map: (r) => ({ ...r, clients: db.select({ n: count() }).from(clients).where(and(eq(clients.priceListId, r.id), isNull(clients.deletedAt))).get()?.n ?? 0, items: db.select({ n: count() }).from(priceListItems).where(and(eq(priceListItems.listId, r.id), isNull(priceListItems.deletedAt))).get()?.n ?? 0 }),
    beforeDelete: (tx, row) => {
      const n = tx.select({ n: count() }).from(clients).where(and(eq(clients.priceListId, row.id), isNull(clients.deletedAt))).get()?.n ?? 0;
      if (n) throw new HttpError(409, "in_use", `${n} client(s) use this price list.`);
    },
  }),
);
clientsRouter.get(
  "/price-lists/:id/items",
  requirePerm("clients", "view"),
  h((req, res) => {
    const rows = db
      .select({ i: priceListItems, nameAr: products.nameAr, nameEn: products.nameEn, menuPrice: products.price, menuCurrency: products.currency })
      .from(priceListItems)
      .innerJoin(products, eq(priceListItems.productId, products.id))
      .where(and(eq(priceListItems.listId, String(req.params.id)), isNull(priceListItems.deletedAt)))
      .all()
      .map((x) => ({ ...x.i, nameAr: x.nameAr, nameEn: x.nameEn, menuPrice: x.menuPrice, menuCurrency: x.menuCurrency }));
    res.json({ rows });
  }),
);
clientsRouter.put(
  "/price-lists/:id/items",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    if (!db.select().from(priceLists).where(and(eq(priceLists.id, id), isNull(priceLists.deletedAt))).get()) throw notFound("price list");
    const list = parse(z.array(z.object({ productId: z.string(), price: z.number().min(0), currency: z.enum(["USD", "SYP"]) })).max(500), req.body.items ?? []);
    db.transaction((tx) => {
      const before = tx.select().from(priceListItems).where(and(eq(priceListItems.listId, id), isNull(priceListItems.deletedAt))).all();
      tx.update(priceListItems).set({ deletedAt: nowIso(), syncedAt: null }).where(and(eq(priceListItems.listId, id), isNull(priceListItems.deletedAt))).run();
      for (const p of list) tx.insert(priceListItems).values({ id: newId(), listId: id, ...p }).run();
      // every price change is kept in the audit log (who, when, old → new)
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "price_list.items", entityId: id, before: before.map((b) => ({ productId: b.productId, price: b.price, currency: b.currency })), after: list });
    });
    res.json({ ok: true });
  }),
);

clientsRouter.use(
  "/tiers",
  crudRouter({
    table: clientTiers,
    module: "clients",
    entity: "client_tier",
    schema: z.object({ ...names, discountPct: z.number().min(0).max(100), discountAmount: z.number().min(0).max(1_000_000_000).default(0), discountCurrency: z.enum(["USD", "SYP"]).default("USD"), sort: z.number().int().min(0).default(0) }),
    beforeDelete: (tx, row) => {
      const n = tx.select({ n: count() }).from(clients).where(and(eq(clients.tierId, row.id), isNull(clients.deletedAt))).get()?.n ?? 0;
      if (n) throw new HttpError(409, "in_use", `${n} client(s) are in this tier.`);
    },
  }),
);

clientsRouter.use(
  "/plans",
  crudRouter({
    table: subscriptionPlans,
    module: "clients",
    entity: "subscription_plan",
    schema: z.object({ ...names, monthlyFee: z.number().min(0), currency: z.enum(["USD", "SYP"]), discountPct: z.number().min(0).max(100).default(0), discountAmount: z.number().min(0).max(1_000_000_000).default(0), includedItems: z.number().int().min(0).default(0), active: z.boolean().default(true) }),
  }),
);

clientsRouter.use(
  "/calls",
  crudRouter({
    table: salesCalls,
    module: "clients",
    entity: "sales_call",
    schema: z.object({
      employeeId: z.string().nullable().optional(),
      clientId: z.string().nullable().optional(),
      prospectName: z.string().trim().max(80).default(""),
      phone: z.string().trim().max(40).default(""),
      date: z.string().min(10).max(10),
      result: z.enum(["no_answer", "interested", "not_interested", "trial_given", "converted", "follow_up"]),
      nextFollowUp: z.string().nullable().optional(),
      note: z.string().max(400).default(""),
    }),
    orderBy: [desc(salesCalls.date), desc(salesCalls.createdAt)],
    map: (r) => ({
      ...r,
      clientName: r.clientId ? (db.select({ n: clients.name }).from(clients).where(eq(clients.id, r.clientId)).get()?.n ?? null) : null,
      employeeName: r.employeeId ? (db.select({ n: employees.name }).from(employees).where(eq(employees.id, r.employeeId)).get()?.n ?? null) : null,
    }),
  }),
);

/* ---------- clients ---------- */
const clientSchema = z.object({
  type: z.enum(["business", "individual"]),
  name: z.string().trim().min(1).max(80),
  contactPerson: z.string().trim().max(80).default(""),
  phone: z.string().trim().max(40).default(""),
  address: z.string().trim().max(200).default(""),
  tierId: z.string().nullable().optional(),
  tagId: z.string().nullable().optional(),
  receiptLanguage: z.enum(["ar", "en"]).default("ar"),
  creditLimitUsd: z.number().min(0).default(0),
  creditBlock: z.boolean().default(false),
  note: z.string().max(400).default(""),
  active: z.boolean().default(true),
  areaId: z.string().nullable().optional(),
  paymentTermsDays: z.number().int().min(0).max(365).optional(),
  priceListId: z.string().nullable().optional(),
  consignment: z.boolean().default(false),
  repId: z.string().nullable().optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  mapUrl: z.string().trim().max(500).default(""),
  dropPoint: z.boolean().default(false),
  dropCutType: z.enum(["pct", "piece", "rent"]).default("pct"),
  dropCutValue: z.number().min(0).max(100_000_000).default(0),
  dropCutCurrency: z.enum(["USD", "SYP"]).default("USD"),
  dropMoney: z.enum(["cash", "balance"]).default("cash"),
}).refine((b) => !(b.dropPoint && b.dropCutType === "pct" && b.dropCutValue > 100), { message: "A percentage cannot be above 100", path: ["dropCutValue"] });
/** On a new client only: what they already owed (+) or had prepaid (−) before the system. */
const openingSchema = z.object({ openingBalance: z.number().default(0), openingCurrency: z.enum(["USD", "SYP"]).optional() });
const nullables = (b: z.infer<typeof clientSchema>) => ({
  tierId: b.tierId ?? null,
  tagId: b.tagId ?? null,
  areaId: b.areaId ?? null,
  priceListId: b.priceListId ?? null,
  repId: b.repId ?? null,
  // a pasted long Google Maps link fills the pin when none was picked on the map
  ...(b.lat != null && b.lng != null ? { lat: b.lat, lng: b.lng } : (parseLatLng(b.mapUrl) ?? { lat: null, lng: null })),
  paymentTermsDays: b.paymentTermsDays ?? getSetting("orders").defaultPaymentTermsDays,
  // our own stand works like consignment: goods are left there and settled on each visit
  consignment: b.consignment || b.dropPoint,
});

const lastOrderDate = (clientId: string) => db.select({ d: max(orders.businessDate) }).from(orders).where(and(eq(orders.clientId, clientId), ne(orders.status, "cancelled"))).get()?.d ?? null;

function summary(c: typeof clients.$inferSelect) {
  const today = localDate();
  const loy = loyaltyStatus(db, c.id, today);
  const sub = subscriptionStatus(db, c.id, today);
  return {
    ...c,
    balanceUsd: clientBalanceUsd(db, c.id),
    loyalty: { count: loy.count, progress: loy.progress, buyQty: loy.buyQty, available: loy.available, enabled: loy.enabled },
    subscription: sub ? { planNameAr: sub.plan.nameAr, planNameEn: sub.plan.nameEn, endDate: sub.endDate, availableIncluded: sub.availableIncluded } : null,
    lastOrderDate: lastOrderDate(c.id),
    aging: clientAging(db, c.id, today),
  };
}

/** What the order screen's client picker needs, for whoever takes orders without seeing the clients section. */
function pickerRow(c: typeof clients.$inferSelect) {
  const { id, name, contactPerson, phone, active, consignment } = c;
  return { id, name, contactPerson, phone, active, consignment, balanceUsd: clientBalanceUsd(db, id), subscription: subscriptionStatus(db, id, localDate()) ? true : null };
}

/** Follow a short Google Maps link (maps.app.goo.gl/…) to the coordinates inside it. Only Google hosts are fetched. */
clientsRouter.post(
  "/resolve-map-link",
  requireAnyPerm(["clients", "create"], ["clients", "edit"]),
  h(async (req, res) => {
    const { url } = parse(z.object({ url: z.string().trim().min(4).max(500) }), req.body);
    let at = parseLatLng(url);
    let next = url;
    for (let hop = 0; !at && hop < 5; hop++) {
      let u: URL;
      try {
        u = new URL(next);
      } catch {
        break;
      }
      if (u.protocol !== "https:" || !MAP_HOSTS.includes(u.hostname)) break;
      const r = await fetch(u, { redirect: "manual", signal: AbortSignal.timeout(6000) }).catch(() => null);
      const loc = r?.headers.get("location");
      if (!loc) {
        // some links land on a page that carries the coordinates in its body
        const body = r && r.ok ? (await r.text()).slice(0, 200_000) : "";
        at = parseLatLng(body.match(/https:\/\/www\.google\.com\/maps[^"'\s]+/)?.[0] ?? "") ?? parseLatLng(body.match(/@-?\d+\.\d+,-?\d+\.\d+/)?.[0] ?? "");
        break;
      }
      next = new URL(loc, u).toString();
      at = parseLatLng(next);
    }
    if (!at) throw new HttpError(422, "map_link_unreadable", "This link has no location in it. Open it in Google Maps, tap Share → Copy link, or pick the spot on the map.");
    res.json(at);
  }),
);

clientsRouter.get(
  "/",
  // order takers pick the client inside the order screen
  requireAnyPerm(["clients", "view"], ["orders", "create"]),
  h((req, res) => {
    const rows = db.select().from(clients).where(isNull(clients.deletedAt)).orderBy(asc(clients.name)).all();
    res.json({ rows: can(req.user, "clients", "view") ? rows.map(summary) : rows.map(pickerRow) });
  }),
);

clientsRouter.post(
  "/",
  requirePerm("clients", "create"),
  h((req, res) => {
    const body = parse(clientSchema, req.body);
    const opening = parse(openingSchema, req.body);
    // A login is made only when the admin typed its username and password (never a made-up one).
    const { portalAccess, portalUsername, portalPassword } = parse(
      z.object({ portalAccess: z.boolean().default(false), portalUsername: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(), portalPassword: z.string().min(6).max(100).optional() }),
      req.body,
    );
    if (portalAccess && (!portalUsername || !portalPassword)) throw new HttpError(400, "login_needs_password", "Type the client's username and password.");
    const id = newId();
    const portal = db.transaction((tx) => {
      tx.insert(clients).values({ id, ...body, ...nullables(body) }).run();
      if (opening.openingBalance) {
        const cur = opening.openingCurrency ?? getSetting("currency.default");
        addClientMove(tx, { clientId: id, type: "opening", amount: -opening.openingBalance, currency: cur, rate: rateFor(cur), note: "Opening balance", userId: req.user!.id, date: localDate() });
      }
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "client", entityId: id, after: { ...body, ...opening } });
      return portalUsername && portalPassword ? createPortalAccount(tx, id, req.user!.id, { username: portalUsername, password: portalPassword }) : null;
    });
    // The password is shown this one time only; it is stored hashed.
    res.status(201).json({ row: summary(db.select().from(clients).where(eq(clients.id, id)).get()!), portal });
  }),
);

clientsRouter.put(
  "/:id",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const before = db.select().from(clients).where(and(eq(clients.id, id), isNull(clients.deletedAt))).get();
    if (!before) throw notFound("client");
    const body = parse(clientSchema, req.body);
    db.transaction((tx) => {
      tx.update(clients).set({ ...body, ...nullables(body), paymentTermsDays: body.paymentTermsDays ?? before.paymentTermsDays, updatedAt: nowIso(), syncedAt: null }).where(eq(clients.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client", entityId: id, before, after: body });
    });
    res.json({ row: summary(db.select().from(clients).where(eq(clients.id, id)).get()!) });
  }),
);

/** Client card: box, analytics, subscription, special prices, recurring orders. */
clientsRouter.get(
  "/:id",
  requirePerm("clients", "view"),
  h((req, res) => {
    const id = String(req.params.id);
    const c = db.select().from(clients).where(and(eq(clients.id, id), isNull(clients.deletedAt))).get();
    if (!c) throw notFound("client");
    const today = localDate();
    const mStart = monthStart(today);
    const live = and(eq(orders.clientId, id), ne(orders.status, "cancelled"), isNull(orders.deletedAt));
    const byCategory = db
      .select({ categoryId: categories.id, nameAr: categories.nameAr, nameEn: categories.nameEn, qty: sql<number>`sum(${orderLines.qty})` })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .innerJoin(products, eq(orderLines.productId, products.id))
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(and(live, gte(orders.businessDate, mStart)))
      .groupBy(categories.id)
      .all();
    const topProducts = db
      .select({ productId: orderLines.productId, nameAr: orderLines.nameAr, nameEn: orderLines.nameEn, qty: sql<number>`sum(${orderLines.qty})` })
      .from(orderLines)
      .innerJoin(orders, eq(orderLines.orderId, orders.id))
      .where(and(live, gte(orders.businessDate, addMonths(today, -3))))
      .groupBy(orderLines.productId)
      .orderBy(desc(sql`sum(${orderLines.qty})`))
      .limit(5)
      .all();
    const monthly = db
      .select({ month: sql<string>`substr(${orders.businessDate},1,7)`, orders: count(), items: sql<number>`sum(${orders.itemsCount})`, totalUsd: sql<number>`sum(${orders.totalUsd})` })
      .from(orders)
      .where(and(live, gte(orders.businessDate, addMonths(mStart, -5))))
      .groupBy(sql`substr(${orders.businessDate},1,7)`)
      .orderBy(asc(sql`substr(${orders.businessDate},1,7)`))
      .all();
    const totals = db.select({ n: count(), sum: sql<number>`coalesce(sum(${orders.totalUsd}),0)` }).from(orders).where(live).get()!;
    const moves = db
      .select({ m: clientMoves, userName: users.name })
      .from(clientMoves)
      .leftJoin(users, eq(clientMoves.userId, users.id))
      .where(and(eq(clientMoves.clientId, id), isNull(clientMoves.deletedAt)))
      .orderBy(desc(clientMoves.createdAt))
      .limit(100)
      .all();
    const subs = db
      .select({ s: subscriptions, p: subscriptionPlans })
      .from(subscriptions)
      .innerJoin(subscriptionPlans, eq(subscriptions.planId, subscriptionPlans.id))
      .where(and(eq(subscriptions.clientId, id), isNull(subscriptions.deletedAt)))
      .orderBy(desc(subscriptions.startDate))
      .limit(12)
      .all();
    const trials = db.select({ n: count() }).from(orders).where(and(eq(orders.clientId, id), eq(orders.type, "trial"), ne(orders.status, "cancelled"))).get()?.n ?? 0;
    const paidUsd = db.select({ s: sql<number>`coalesce(sum(${payments.amountUsd}),0)` }).from(payments).where(and(eq(payments.clientId, id), isNull(payments.deletedAt))).get()?.s ?? 0;
    const returnsUsd = db.select({ s: sql<number>`coalesce(sum(${returns.totalUsd}),0)` }).from(returns).where(and(eq(returns.clientId, id), isNull(returns.deletedAt))).get()?.s ?? 0;
    res.json({
      totals: { salesUsd: round4(totals.sum), paidUsd: round4(paidUsd), returnsUsd: round4(returnsUsd) },
      area: c.areaId ? (db.select().from(lookups).where(eq(lookups.id, c.areaId)).get() ?? null) : null,
      priceList: c.priceListId ? (db.select().from(priceLists).where(eq(priceLists.id, c.priceListId)).get() ?? null) : null,
      rep: c.repId ? (db.select({ id: employees.id, name: employees.name }).from(employees).where(eq(employees.id, c.repId)).get() ?? null) : null,
      returns: db.select().from(returns).where(and(eq(returns.clientId, id), isNull(returns.deletedAt))).orderBy(desc(returns.number)).limit(30).all(),
      consignments: db.select().from(consignments).where(and(eq(consignments.clientId, id), isNull(consignments.deletedAt))).orderBy(desc(consignments.number)).limit(30).all(),
      client: summary(c),
      loyalty: loyaltyStatus(db, id, today),
      analytics: { byCategory, topProducts, monthly, ordersCount: totals.n, avgOrderUsd: totals.n ? round4(totals.sum / totals.n) : 0, lastOrderDate: lastOrderDate(id), trials, converted: !!c.convertedAt },
      moves: moves.map((m) => ({ ...m.m, userName: m.userName })),
      subscriptions: subs.map((x) => ({ ...x.s, plan: x.p })),
      prices: db
        .select({ cp: clientPrices, nameAr: products.nameAr, nameEn: products.nameEn })
        .from(clientPrices)
        .innerJoin(products, eq(clientPrices.productId, products.id))
        .where(and(eq(clientPrices.clientId, id), isNull(clientPrices.deletedAt)))
        .all()
        .map((x) => ({ ...x.cp, nameAr: x.nameAr, nameEn: x.nameEn })),
      recurring: db
        .select()
        .from(recurringOrders)
        .where(and(eq(recurringOrders.clientId, id), isNull(recurringOrders.deletedAt)))
        .all()
        .map((r) => ({ ...r, lines: JSON.parse(r.linesJson) })),
    });
  }),
);

/** Money from the client into a box: pays their debt or tops up a prepaid balance. */
clientsRouter.post(
  "/:id/payments",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(z.object({ amount: z.number().positive(), currency: z.enum(["USD", "SYP"]), methodId: z.string(), kind: z.enum(["client_payment", "topup"]).default("client_payment"), note: z.string().max(200).default("") }), req.body);
    const out = db.transaction((tx) => {
      const c = tx.select().from(clients).where(and(eq(clients.id, id), isNull(clients.deletedAt))).get();
      if (!c) throw notFound("client");
      const date = localDate();
      assertDayOpen(tx, date);
      const method = getMethod(tx, body.methodId);
      if (method.kind !== "box" || !method.boxId) throw new HttpError(400, "method_not_box", "Choose cash, Sham Cash or another box method.");
      const rate = rateFor(body.currency);
      const pid = newId();
      tx.insert(payments).values({ id: pid, kind: body.kind, clientId: id, methodId: method.id, boxId: method.boxId, amount: body.amount, currency: body.currency, fxRate: rate, amountUsd: round4(toUsd(body.amount, body.currency, rate)), note: body.note, userId: req.user!.id, businessDate: date }).run();
      addBoxMove(tx, { boxId: method.boxId, type: body.kind === "topup" ? "topup" : "client_payment", amount: body.amount, currency: body.currency, rate, refType: "payment", refId: pid, note: c.name, userId: req.user!.id, date });
      addClientMove(tx, { clientId: id, type: body.kind === "topup" ? "topup" : "payment", amount: body.amount, currency: body.currency, rate, paymentId: pid, note: body.note, userId: req.user!.id, date });
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "client.payment", entityId: pid, after: { client: c.name, ...body } });
      return { paymentId: pid, balanceUsd: clientBalanceUsd(tx, id) };
    });
    res.status(201).json(out);
  }),
);

/** Admin correction of a client box (always logged). */
clientsRouter.post(
  "/:id/adjust",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(z.object({ amount: z.number().refine((v) => v !== 0, "Cannot be zero"), currency: z.enum(["USD", "SYP"]), note: z.string().trim().min(3).max(200) }), req.body);
    const balanceUsd = db.transaction((tx) => {
      if (!tx.select().from(clients).where(eq(clients.id, id)).get()) throw notFound("client");
      const rate = rateFor(body.currency);
      addClientMove(tx, { clientId: id, type: "adjust", amount: body.amount, currency: body.currency, rate, note: body.note, userId: req.user!.id, date: localDate() });
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client.adjust", entityId: id, after: body });
      return clientBalanceUsd(tx, id);
    });
    res.json({ balanceUsd });
  }),
);

/**
 * The card shown the moment a shop is picked on a new invoice: last order, debt, late or not,
 * the prices agreed with them, and what they bought this month.
 */
clientsRouter.get(
  "/:id/snapshot",
  requirePerm("orders", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const c = db.select().from(clients).where(and(eq(clients.id, id), isNull(clients.deletedAt))).get();
    if (!c) throw notFound("client");
    const today = localDate();
    const last = db.select().from(orders).where(and(eq(orders.clientId, id), ne(orders.status, "cancelled"), isNull(orders.deletedAt))).orderBy(desc(orders.number)).get();
    const month = db
      .select({ n: count(), usd: sql<number>`coalesce(sum(${orders.totalUsd}),0)`, items: sql<number>`coalesce(sum(${orders.itemsCount}),0)` })
      .from(orders)
      .where(and(eq(orders.clientId, id), ne(orders.status, "cancelled"), gte(orders.businessDate, monthStart(today))))
      .get()!;
    const listPrices = c.priceListId ? db.select().from(priceListItems).where(and(eq(priceListItems.listId, c.priceListId), isNull(priceListItems.deletedAt))).all() : [];
    const own = db.select().from(clientPrices).where(and(eq(clientPrices.clientId, id), isNull(clientPrices.deletedAt))).all();
    const agreed = db
      .select({ id: products.id, nameAr: products.nameAr, nameEn: products.nameEn, price: products.price, currency: products.currency })
      .from(products)
      .where(and(isNull(products.deletedAt), eq(products.active, true)))
      .all()
      .map((p) => {
        const o = own.find((x) => x.productId === p.id);
        const l = listPrices.find((x) => x.productId === p.id);
        const src = o ? "client" : l ? "list" : "menu";
        return { productId: p.id, nameAr: p.nameAr, nameEn: p.nameEn, price: o?.price ?? l?.price ?? p.price, currency: o?.currency ?? l?.currency ?? p.currency, from: src };
      })
      .filter((p) => p.from !== "menu");
    const tier = c.tierId ? db.select().from(clientTiers).where(eq(clientTiers.id, c.tierId)).get() : null;
    res.json({
      client: { id: c.id, name: c.name, phone: c.phone, creditLimitUsd: c.creditLimitUsd, creditBlock: c.creditBlock, consignment: c.consignment, paymentTermsDays: c.paymentTermsDays },
      lastOrder: last ? { id: last.id, number: last.number, date: last.businessDate, total: last.total, currency: last.currency, items: last.itemsCount } : null,
      aging: clientAging(db, id, today),
      month: { orders: month.n, salesUsd: round4(month.usd), items: month.items },
      tier: tier ? { nameAr: tier.nameAr, nameEn: tier.nameEn, discountPct: tier.discountPct, discountAmount: tier.discountAmount, discountCurrency: tier.discountCurrency } : null,
      agreedPrices: agreed,
      openConsignments: db.select({ n: count() }).from(consignments).where(and(eq(consignments.clientId, id), eq(consignments.status, "open"))).get()?.n ?? 0,
    });
  }),
);

clientsRouter.get(
  "/:id/statement",
  requirePerm("clients", "view"),
  h((req, res) => {
    const id = String(req.params.id);
    const q = parse(z.object({ from: z.string(), to: z.string() }), req.query);
    const c = db.select().from(clients).where(eq(clients.id, id)).get();
    if (!c) throw notFound("client");
    const opening = db.select({ s: sql<number>`coalesce(sum(${clientMoves.amountUsd}),0)` }).from(clientMoves).where(and(eq(clientMoves.clientId, id), isNull(clientMoves.deletedAt), lt(clientMoves.businessDate, q.from))).get()?.s ?? 0;
    const rows = db
      .select()
      .from(clientMoves)
      .where(and(eq(clientMoves.clientId, id), isNull(clientMoves.deletedAt), gte(clientMoves.businessDate, q.from), lte(clientMoves.businessDate, q.to)))
      .orderBy(asc(clientMoves.createdAt))
      .all();
    let run = opening;
    const lines = rows.map((m) => {
      run = round4(run + m.amountUsd);
      return { ...m, balanceUsd: run };
    });
    const ordersInRange = db
      .select({ number: orders.number, date: orders.businessDate, total: orders.total, currency: orders.currency, itemsCount: orders.itemsCount, id: orders.id, totalUsd: orders.totalUsd, paidAmount: orders.paidAmount, fxRate: orders.fxRate, paymentStatus: orders.paymentStatus })
      .from(orders)
      .where(and(eq(orders.clientId, id), ne(orders.status, "cancelled"), gte(orders.businessDate, q.from), lte(orders.businessDate, q.to)))
      .orderBy(asc(orders.number))
      .all();
    const returnsInRange = db.select().from(returns).where(and(eq(returns.clientId, id), isNull(returns.deletedAt), gte(returns.businessDate, q.from), lte(returns.businessDate, q.to))).orderBy(asc(returns.number)).all();
    // For the full client report: what they took, per product, and the money in the period.
    const productsTaken = db.all<{ name_ar: string; name_en: string; qty: number; usd: number }>(
      sql`select l.name_ar, l.name_en, sum(l.qty) as qty, sum(case when o.currency = 'USD' then l.line_total else l.line_total / nullif(o.fx_rate,0) end) as usd
          from order_lines l join orders o on o.id = l.order_id
          where o.client_id = ${id} and o.status != 'cancelled' and o.deleted_at is null and o.business_date between ${q.from} and ${q.to}
          group by l.product_id order by qty desc`,
    );
    const sumMoves = (types: string[]) => round4(rows.filter((m) => types.includes(m.type)).reduce((s, m) => s + m.amountUsd, 0));
    const boughtUsd = round4(ordersInRange.reduce((s, o) => s + (o.totalUsd ?? 0), 0));
    const paidOnSpotUsd = round4(ordersInRange.reduce((s, o) => s + Math.min(o.totalUsd ?? 0, o.currency === "USD" ? o.paidAmount : o.fxRate ? o.paidAmount / o.fxRate : 0), 0));
    const summary = {
      orders: ordersInRange.length,
      items: ordersInRange.reduce((s, o) => s + o.itemsCount, 0),
      boughtUsd,
      paidOnSpotUsd,
      paymentsUsd: sumMoves(["payment", "topup"]),
      returnsUsd: round4(returnsInRange.reduce((s, r) => s + r.totalUsd, 0)),
      returnedQty: returnsInRange.length ? (db.get<{ q: number }>(sql`select coalesce(sum(rl.qty),0) as q from return_lines rl join returns r on r.id = rl.return_id where r.client_id = ${id} and r.deleted_at is null and r.business_date between ${q.from} and ${q.to}`)?.q ?? 0) : 0,
    };
    res.json({
      client: c,
      from: q.from,
      to: q.to,
      openingUsd: round4(opening),
      closingUsd: round4(run),
      lines,
      orders: ordersInRange,
      returns: returnsInRange,
      aging: clientAging(db, id),
      products: productsTaken.map((p) => ({ nameAr: p.name_ar, nameEn: p.name_en, qty: p.qty, usd: round4(p.usd) })),
      summary,
    });
  }),
);

/** This client's own invoice design (title, texts, which parts show, colour). */
const invoiceTemplateSchema = z.object({
  size: z.enum(["default", "a4", "thermal"]),
  title: z.string().trim().max(80),
  intro: z.string().trim().max(1000),
  footer: z.string().trim().max(500),
  showLogo: z.boolean(),
  showUnitPrice: z.boolean(),
  showAccount: z.boolean(),
  showPayment: z.boolean(),
  showSignatures: z.boolean(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour"),
});
clientsRouter.put(
  "/:id/invoice-template",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const before = db.select({ t: clients.invoiceTemplate }).from(clients).where(and(eq(clients.id, id), isNull(clients.deletedAt))).get();
    if (!before) throw notFound("client");
    // null = back to the standard invoice
    const body = req.body?.template === null ? null : parse(invoiceTemplateSchema, req.body?.template ?? {});
    const json = body ? JSON.stringify(body) : "";
    db.transaction((tx) => {
      tx.update(clients).set({ invoiceTemplate: json, updatedAt: nowIso(), syncedAt: null }).where(eq(clients.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client.invoice_template", entityId: id, before: before.t || null, after: body });
    });
    res.json({ template: readInvoiceTemplate(json), custom: !!json });
  }),
);

clientsRouter.put(
  "/:id/prices",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const list = parse(z.array(z.object({ productId: z.string(), price: z.number().min(0), currency: z.enum(["USD", "SYP"]) })).max(200), req.body.prices ?? []);
    db.transaction((tx) => {
      tx.update(clientPrices).set({ deletedAt: nowIso(), syncedAt: null }).where(and(eq(clientPrices.clientId, id), isNull(clientPrices.deletedAt))).run();
      for (const p of list) tx.insert(clientPrices).values({ id: newId(), clientId: id, ...p }).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client.prices", entityId: id, after: list });
    });
    res.json({ ok: true });
  }),
);

clientsRouter.post(
  "/:id/subscribe",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(z.object({ planId: z.string(), startDate: z.string().min(10).max(10).optional(), autoRenew: z.boolean().default(true) }), req.body);
    const out = db.transaction((tx) => {
      const plan = tx.select().from(subscriptionPlans).where(and(eq(subscriptionPlans.id, body.planId), isNull(subscriptionPlans.deletedAt))).get();
      if (!plan) throw notFound("plan");
      const start = body.startDate ?? localDate();
      if (subscriptionStatus(tx, id, start)) throw new HttpError(409, "has_subscription", "This client already has an active subscription for that date.");
      const r = startSubscription(tx, { clientId: id, planId: plan.id, startDate: start, userId: req.user!.id, rate: rateFor(plan.currency), today: localDate(), autoRenew: body.autoRenew });
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "subscription", entityId: r.id, after: { client: id, plan: plan.nameEn, start, end: r.endDate } });
      return r;
    });
    res.status(201).json(out);
  }),
);

clientsRouter.post(
  "/subscriptions/:sid/cancel",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const sid = String(req.params.sid);
    const s = db.select().from(subscriptions).where(eq(subscriptions.id, sid)).get();
    if (!s) throw notFound("subscription");
    db.update(subscriptions).set({ status: "cancelled", autoRenew: false, updatedAt: nowIso(), syncedAt: null }).where(eq(subscriptions.id, sid)).run();
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "subscription", entityId: sid, after: { status: "cancelled" } });
    res.json({ ok: true });
  }),
);

/* ---------- client portal login ---------- */
/** Optional: the admin picks the username and password instead of having them made up. */
/** The admin always types the password; the username may stay as it is on a reset. */
const chosenSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._-]+$/).optional(),
  password: z.string().min(6).max(100),
});
type Chosen = z.infer<typeof chosenSchema>;

const assertUsernameFree = (tx: Q, username: string, exceptAccountId?: string) => {
  const hit = tx.select({ id: clientAccounts.id }).from(clientAccounts).where(eq(clientAccounts.username, username)).get();
  if (hit && hit.id !== exceptAccountId) throw new HttpError(409, "duplicate", "This username is taken.");
};

function createPortalAccount(tx: Q, clientId: string, userId: string, chosen: { username: string; password: string }) {
  const c = tx.select().from(clients).where(and(eq(clients.id, clientId), isNull(clients.deletedAt))).get();
  if (!c) throw notFound("client");
  if (accountOf(tx, clientId)) throw new HttpError(409, "has_account", "This client already has a portal login.");
  const username = chosen.username.toLowerCase();
  assertUsernameFree(tx, username);
  const password = chosen.password;
  const id = newId();
  // The shop owns the password: the client signs in with it and can't change it.
  tx.insert(clientAccounts).values({ id, clientId, username, passwordHash: hashPassword(password), mustChangePassword: false }).run();
  writeAudit(tx, { userId, action: "create", entity: "client_account", entityId: id, after: { client: c.name, username } });
  return { username, password };
}

const portalOut = (a: typeof clientAccounts.$inferSelect | undefined) =>
  a ? { username: a.username, active: a.active, mustChangePassword: a.mustChangePassword, showPrices: a.showPrices, lastLoginAt: a.lastLoginAt, createdAt: a.createdAt } : null;

clientsRouter.get(
  "/:id/portal",
  requirePerm("clients", "view"),
  h((req, res) => res.json({ account: portalOut(accountOf(db, String(req.params.id))) })),
);

clientsRouter.post(
  "/:id/portal",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const chosen = parse(chosenSchema.required({ username: true }), req.body ?? {});
    const credentials = db.transaction((tx) => createPortalAccount(tx, id, req.user!.id, chosen));
    res.status(201).json({ credentials, account: portalOut(accountOf(db, id)) });
  }),
);

/** New password typed by the admin, optionally a new username. Every phone logged in to this account is signed out. */
clientsRouter.post(
  "/:id/portal/reset",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(chosenSchema, req.body ?? {});
    const credentials = db.transaction((tx) => {
      const a = accountOf(tx, id);
      if (!a) throw notFound("portal login");
      const username = body.username ? body.username.toLowerCase() : a.username;
      assertUsernameFree(tx, username, a.id);
      const password = body.password;
      tx.update(clientAccounts).set({ username, passwordHash: hashPassword(password), mustChangePassword: false, active: true, updatedAt: nowIso(), syncedAt: null }).where(eq(clientAccounts.id, a.id)).run();
      tx.delete(clientSessions).where(eq(clientSessions.accountId, a.id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client_account", entityId: a.id, after: { username, password: "reset" } });
      return { username, password };
    });
    res.json({ credentials, account: portalOut(accountOf(db, id)) });
  }),
);

clientsRouter.put(
  "/:id/portal",
  requirePerm("clients", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(z.object({ active: z.boolean().optional(), showPrices: z.boolean().optional() }), req.body);
    db.transaction((tx) => {
      const a = accountOf(tx, id);
      if (!a) throw notFound("portal login");
      tx.update(clientAccounts).set({ ...body, updatedAt: nowIso(), syncedAt: null }).where(eq(clientAccounts.id, a.id)).run();
      if (body.active === false) tx.delete(clientSessions).where(eq(clientSessions.accountId, a.id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "client_account", entityId: a.id, after: body });
    });
    res.json({ account: portalOut(accountOf(db, id)) });
  }),
);

/* ---------- recurring orders ---------- */
const recurringSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  lines: z.array(z.object({ productId: z.string(), qty: z.number().int().min(1).max(1000), optionIds: z.array(z.string()).default([]) })).min(1).max(50),
  note: z.string().max(200).default(""),
  active: z.boolean().default(true),
});

clientsRouter.post(
  "/:id/recurring",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(recurringSchema, req.body);
    assertOrderQtys(body.lines);
    const rid = newId();
    db.insert(recurringOrders).values({ id: rid, clientId: id, days: body.days.join(","), linesJson: JSON.stringify(body.lines), note: body.note, active: body.active }).run();
    writeAudit(db, { userId: req.user!.id, action: "create", entity: "recurring_order", entityId: rid, after: body });
    res.status(201).json({ id: rid });
  }),
);
clientsRouter.put(
  "/recurring/:rid",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const rid = String(req.params.rid);
    const body = parse(recurringSchema, req.body);
    assertOrderQtys(body.lines);
    db.update(recurringOrders).set({ days: body.days.join(","), linesJson: JSON.stringify(body.lines), note: body.note, active: body.active, updatedAt: nowIso(), syncedAt: null }).where(eq(recurringOrders.id, rid)).run();
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "recurring_order", entityId: rid, after: body });
    res.json({ ok: true });
  }),
);
clientsRouter.delete(
  "/recurring/:rid",
  requirePerm("clients", "edit"),
  h((req, res) => {
    const rid = String(req.params.rid);
    db.update(recurringOrders).set({ deletedAt: nowIso(), syncedAt: null }).where(eq(recurringOrders.id, rid)).run();
    writeAudit(db, { userId: req.user!.id, action: "delete", entity: "recurring_order", entityId: rid });
    res.json({ ok: true });
  }),
);
