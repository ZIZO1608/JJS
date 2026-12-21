import { and, asc, eq, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { clients, heldOrders, users } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { can, requirePerm, type AuthUser } from "../lib/auth.js";
import { nextNumber, type Q } from "../lib/biz.js";
import { h, HttpError, newId, notFound, nowIso, parse } from "../lib/util.js";
import { assertOrderQtys, createOrder, priceOrder } from "../services/orders.js";
import { acceptOrderRequest } from "../services/portal.js";
import { assertMayDiscount, orderInputSchema } from "./orders.js";

/** The cashier screen: baskets on hold, and selling (a walk-in, a client, a held basket or a portal request). */
export const cashierRouter = Router();

const lineSchema = z.object({
  productId: z.string(),
  qty: z.number().int().min(1).max(1000),
  optionIds: z.array(z.string()).max(20).default([]),
  discount: z.object({ kind: z.enum(["pct", "off", "price"]), value: z.number().min(0).max(1_000_000_000) }).nullable().optional(),
});

/** The basket exactly as the cashier screen keeps it, so a held one opens back the same. */
const basketSchema = z.object({
  clientId: z.string().nullable(),
  fulfilment: z.enum(["pickup", "delivery"]),
  methodId: z.string().nullable(),
  discountMode: z.enum(["pct", "USD", "SYP"]).default("pct"),
  discountValue: z.string().max(20).default(""),
  paidNow: z.string().max(20).default(""),
  note: z.string().max(300).default(""),
  lines: z.array(lineSchema).min(1, "Add at least one item.").max(80),
  gifts: z.array(z.object({ ruleId: z.string(), productId: z.string(), qty: z.number().int().min(1).max(1000) })).max(40).default([]),
});

const holdSchema = z.object({
  basket: basketSchema,
  /** The same basket as an order, to price it here. */
  order: orderInputSchema,
  label: z.string().trim().max(60).default(""),
  total: z.number().min(0).max(1e12).default(0),
  currency: z.enum(["USD", "SYP"]).default("USD"),
});

const openHeld = (tx: Q, id: string) => {
  const r = tx.select().from(heldOrders).where(eq(heldOrders.id, id)).get();
  if (!r) throw notFound("held order");
  if (r.deletedAt || r.orderId) throw new HttpError(409, "held_gone", "This waiting order was already sold or removed.");
  return r;
};

/** A basket with a discount is a manager's decision: whoever can't give one can't save, change or sell it (never silently drop it). */
const assertMayHandle = (user: AuthUser, b: z.infer<typeof basketSchema>) => {
  // read the way the screen reads it (num() in web/src/lib/format.ts): Arabic digits and commas count
  const typed = b.discountValue.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/,/g, "").trim();
  const discounted = Number(typed) > 0 || b.lines.some((l) => l.discount && l.discount.value > 0);
  if (discounted && !can(user, "orders", "edit")) throw new HttpError(403, "held_discount", "This waiting order has a discount: someone who may give discounts has to finish it.");
};

/** Priced on the server so the waiting list never shows 0 because the screen hadn't priced it yet. */
const holdValues = (tx: Q, b: z.infer<typeof holdSchema>) => {
  let total = b.total;
  let currency = b.currency;
  try {
    const q = priceOrder(tx, b.order);
    total = q.total;
    currency = q.currency;
  } catch {
    /* a product left the menu since: keep the screen's figure, the real price is set at sale */
  }
  return {
    clientId: b.basket.clientId,
    label: b.label,
    dataJson: JSON.stringify(b.basket),
    itemsCount: b.basket.lines.reduce((s, l) => s + l.qty, 0),
    total,
    currency,
  };
};

cashierRouter.get(
  "/held",
  requirePerm("orders", "create"),
  h((_req, res) => {
    const rows = db
      .select({ r: heldOrders, clientName: clients.name, userName: users.name })
      .from(heldOrders)
      .leftJoin(clients, eq(heldOrders.clientId, clients.id))
      .leftJoin(users, eq(heldOrders.userId, users.id))
      .where(and(isNull(heldOrders.deletedAt), isNull(heldOrders.orderId)))
      .orderBy(asc(heldOrders.createdAt))
      .limit(200)
      .all();
    res.json({
      rows: rows.map((x) => ({
        id: x.r.id,
        number: x.r.number,
        label: x.r.label,
        clientId: x.r.clientId,
        clientName: x.clientName,
        userName: x.userName,
        itemsCount: x.r.itemsCount,
        total: x.r.total,
        currency: x.r.currency,
        createdAt: x.r.createdAt,
        updatedAt: x.r.updatedAt,
        basket: JSON.parse(x.r.dataJson) as z.infer<typeof basketSchema>,
      })),
    });
  }),
);

cashierRouter.post(
  "/held",
  requirePerm("orders", "create"),
  h((req, res) => {
    const body = parse(holdSchema, req.body);
    assertMayHandle(req.user!, body.basket);
    const out = db.transaction((tx) => {
      const id = newId();
      const number = nextNumber(tx, heldOrders, heldOrders.number);
      const v = holdValues(tx, body);
      tx.insert(heldOrders).values({ id, number, userId: req.user!.id, ...v }).run();
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "held_order", entityId: id, after: { number, items: v.itemsCount, total: v.total, clientId: body.basket.clientId } });
      return { id, number };
    });
    res.status(201).json(out);
  }),
);

cashierRouter.put(
  "/held/:id",
  requirePerm("orders", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(holdSchema, req.body);
    assertMayHandle(req.user!, body.basket);
    const number = db.transaction((tx) => {
      const r = openHeld(tx, id);
      assertMayHandle(req.user!, JSON.parse(r.dataJson));
      const v = holdValues(tx, body);
      tx.update(heldOrders).set({ ...v, updatedAt: nowIso() }).where(eq(heldOrders.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "held_order", entityId: id, after: { number: r.number, items: v.itemsCount, total: v.total } });
      return r.number;
    });
    res.json({ id, number });
  }),
);

cashierRouter.delete(
  "/held/:id",
  requirePerm("orders", "create"),
  h((req, res) => {
    const id = String(req.params.id);
    db.transaction((tx) => {
      const r = openHeld(tx, id);
      tx.update(heldOrders).set({ deletedAt: nowIso(), updatedAt: nowIso() }).where(eq(heldOrders.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "delete", entity: "held_order", entityId: id, before: { number: r.number, items: r.itemsCount, total: r.total } });
    });
    res.json({ ok: true });
  }),
);

/**
 * Sell the basket. With `heldId` the held basket is closed in the same step (it can't be sold twice);
 * with `requestId` the client's portal request is accepted as the cashier changed it.
 */
cashierRouter.post(
  "/sell",
  requirePerm("orders", "create"),
  h((req, res) => {
    const body = parse(z.object({ order: orderInputSchema, heldId: z.string().nullable().optional(), requestId: z.string().nullable().optional() }), req.body);
    if (!body.order.lines.length) throw new HttpError(400, "empty_order", "Add at least one item.");
    if (body.heldId && body.requestId) throw new HttpError(400, "invalid_input", "Sell either a held basket or a client request, not both.");
    assertOrderQtys(body.order.lines);
    assertMayDiscount(req.user!, body.order);
    if (body.requestId && !can(req.user, "orders", "edit")) throw new HttpError(403, "forbidden", "Only whoever answers client requests can sell one.");
    const userId = req.user!.id;
    const out = db.transaction((tx) => {
      const held = body.heldId ? openHeld(tx, body.heldId) : null;
      if (held) assertMayHandle(req.user!, JSON.parse(held.dataJson));
      let order: ReturnType<typeof createOrder>;
      if (body.requestId) {
        const r = acceptOrderRequest(tx, body.requestId, userId, body.order);
        order = r.order;
        writeAudit(tx, { userId, action: "create", entity: "order", entityId: order.id, after: { fromRequest: r.request.number, number: order.number, total: order.priced.total, currency: order.priced.currency, source: "portal", via: "cashier" } });
      } else {
        order = createOrder(tx, body.order, userId);
        writeAudit(tx, { userId, action: "create", entity: "order", entityId: order.id, after: { number: order.number, total: order.priced.total, currency: order.priced.currency, type: body.order.type, items: order.priced.itemsCount, via: "cashier", held: held?.number } });
      }
      if (held) tx.update(heldOrders).set({ orderId: order.id, deletedAt: nowIso(), updatedAt: nowIso() }).where(eq(heldOrders.id, held.id)).run();
      return order;
    });
    res.status(201).json({ id: out.id, number: out.number, total: out.priced.total, currency: out.priced.currency });
  }),
);
