import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { boxMoves, items, locations, priceChanges, purchaseLines, purchases, suppliers } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { requirePerm } from "../lib/auth.js";
import { assertDayOpen, convert, localDate, nextNumber, rateFor, roundMoney, round4, toUsd } from "../lib/biz.js";
import { crudRouter } from "../lib/crud.js";
import { h, HttpError, newId, notFound, nowIso, parse } from "../lib/util.js";
import { payFromBox } from "../services/money.js";
import { addStock, defaultLocation } from "../services/stock.js";
import { paySupplier, supplierDue } from "../services/wholesale.js";
import { getSetting } from "../lib/settings.js";

export const purchasingRouter = Router();

purchasingRouter.use(
  "/suppliers",
  crudRouter({
    table: suppliers,
    module: "purchasing",
    entity: "supplier",
    schema: z.object({
      name: z.string().trim().min(1).max(80),
      phone: z.string().trim().max(40).default(""),
      note: z.string().max(300).default(""),
      active: z.boolean().default(true),
      openingBalance: z.number().min(0).default(0),
      openingCurrency: z.enum(["USD", "SYP"]).default("SYP"),
      paymentTermsDays: z.number().int().min(0).max(365).default(0),
    }),
    // no opening balance needs no rate: a pounds supplier starting at 0 must save even before a rate is set
    // The opening debt is fixed in dollars when it is entered: editing the phone must not re-price it at today's rate.
    beforeSave: (_tx, body, before) =>
      before && before.openingBalance === body.openingBalance && before.openingCurrency === body.openingCurrency
        ? { openingUsd: before.openingUsd }
        : { openingUsd: body.openingBalance ? round4(toUsd(body.openingBalance, body.openingCurrency, rateFor(body.openingCurrency))) : 0 },
    map: (r) => {
      const d = supplierDue(db, r.id);
      return { ...r, dueUsd: d.totalDueUsd, overdueUsd: d.overdueUsd, openInvoices: d.open.length };
    },
  }),
);

/** Everything we bought from and paid to one supplier, with a running balance (what we owe). */
purchasingRouter.get(
  "/suppliers/:id/statement",
  requirePerm("purchasing", "view"),
  h((req, res) => {
    const id = String(req.params.id);
    const s = db.select().from(suppliers).where(eq(suppliers.id, id)).get();
    if (!s) throw notFound("supplier");
    const q = parse(z.object({ from: z.string().default("2000-01-01"), to: z.string().default(localDate()) }), req.query);
    const buys = db.select().from(purchases).where(and(eq(purchases.supplierId, id), isNull(purchases.deletedAt))).orderBy(asc(purchases.date)).all();
    const ids = buys.map((b) => b.id);
    const pays = db
      .select()
      .from(boxMoves)
      .where(and(isNull(boxMoves.deletedAt), or(and(eq(boxMoves.refType, "supplier"), eq(boxMoves.refId, id)), ids.length ? and(eq(boxMoves.refType, "purchase"), inArray(boxMoves.refId, ids)) : undefined)))
      .all();
    const events = [
      ...buys.map((b) => ({ date: b.date, at: b.createdAt, kind: "purchase" as const, ref: `#${b.number}${b.supplierRef ? ` (${b.supplierRef})` : ""}`, owedUsd: b.totalUsd, paidUsd: 0, amount: b.total, currency: b.currency })),
      ...pays.map((p) => ({ date: p.businessDate, at: p.createdAt, kind: "payment" as const, ref: p.note, owedUsd: 0, paidUsd: -p.amountUsd, amount: -p.amount, currency: p.currency })),
    ].sort((a, b) => a.at.localeCompare(b.at));
    let run = s.openingUsd;
    let opening = s.openingUsd;
    const lines: (typeof events[number] & { balanceUsd: number })[] = [];
    for (const e of events) {
      run = round4(run + e.owedUsd - e.paidUsd);
      if (e.date < q.from) opening = run;
      else if (e.date <= q.to) lines.push({ ...e, balanceUsd: run });
    }
    res.json({ supplier: s, from: q.from, to: q.to, openingUsd: round4(opening), closingUsd: round4(run), lines, due: supplierDue(db, id) });
  }),
);

purchasingRouter.post(
  "/suppliers/:id/pay",
  requirePerm("purchasing", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const body = parse(z.object({ amount: z.number().positive(), currency: z.enum(["USD", "SYP"]), boxId: z.string().min(1), note: z.string().max(200).optional() }), req.body);
    const due = db.transaction((tx) => {
      const d = paySupplier(tx, id, body, req.user!.id);
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "supplier.payment", entityId: id, after: body });
      return d;
    });
    res.json({ due });
  }),
);

/** Suppliers we owe, biggest first. */
purchasingRouter.get(
  "/debts",
  requirePerm("purchasing", "view"),
  h((_req, res) => {
    const rows = db
      .select()
      .from(suppliers)
      .where(isNull(suppliers.deletedAt))
      .all()
      .map((s) => ({ id: s.id, name: s.name, phone: s.phone, ...supplierDue(db, s.id) }))
      .filter((s) => s.totalDueUsd > 0.009)
      .sort((a, b) => b.totalDueUsd - a.totalDueUsd);
    res.json({ rows, totalUsd: round4(rows.reduce((t, r) => t + r.totalDueUsd, 0)), overdueUsd: round4(rows.reduce((t, r) => t + r.overdueUsd, 0)) });
  }),
);

/** Ingredient price changes recorded from purchases. */
purchasingRouter.get(
  "/price-changes",
  requirePerm("purchasing", "view"),
  h((req, res) => {
    const q = parse(z.object({ from: z.string().optional() }), req.query);
    const rows = db
      .select({ c: priceChanges, nameAr: items.nameAr, nameEn: items.nameEn, unitCode: items.unitCode })
      .from(priceChanges)
      .innerJoin(items, eq(priceChanges.itemId, items.id))
      .where(and(isNull(priceChanges.deletedAt), q.from ? gte(priceChanges.businessDate, q.from) : undefined))
      .orderBy(desc(priceChanges.createdAt))
      .limit(300)
      .all()
      .map((x) => ({ ...x.c, nameAr: x.nameAr, nameEn: x.nameEn, unitCode: x.unitCode }));
    res.json({ rows });
  }),
);

const lineSchema = z.object({
  itemId: z.string().min(1),
  qty: z.number().positive().max(1_000_000),
  /** qty and unitPrice are per pack/carton (the item's pack size converts them to base units). */
  inPacks: z.boolean().default(false),
  unitPrice: z.number().min(0).max(100_000_000),
  /** Optional: the shop no longer picks places, the default one is used. */
  locationId: z.string().min(1).optional(),
  expiresAt: z.string().nullable().optional(),
});
/** Bought by value only ("lettuce, 50,000"): nothing enters stock. Either a listed material or a typed name. */
const extraSchema = z
  .object({
    itemId: z.string().min(1).nullable().default(null),
    name: z.string().trim().max(80).default(""),
    /** Free text such as "13 bags"; only shown, never counted. */
    qtyNote: z.string().trim().max(40).default(""),
    amount: z.number().positive().max(10_000_000_000),
  })
  .refine((x) => x.itemId || x.name, { message: "Write what was bought.", path: ["name"] });
type Extra = z.infer<typeof extraSchema>;
const purchaseSchema = z.object({
  supplierId: z.string().nullable().optional(),
  currency: z.enum(["USD", "SYP"]),
  lines: z.array(lineSchema).max(100).default([]),
  extras: z.array(extraSchema).max(100).default([]),
  paid: z.number().min(0).default(0),
  boxId: z.string().nullable().optional(),
  note: z.string().trim().max(2000).default(""),
  supplierRef: z.string().trim().max(60).default(""),
  /** Discount on the whole invoice and transport paid for it, in the invoice currency. Both are spread over the lines' cost. */
  discount: z.number().min(0).default(0),
  transport: z.number().min(0).default(0),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  photo: z.string().max(1_500_000).default(""),
}).refine((p) => p.lines.length + p.extras.length > 0, { message: "Add at least one item.", path: ["lines"] });

const outOf = (id: string) => {
  const p = db.select({ p: purchases, supplierName: suppliers.name }).from(purchases).leftJoin(suppliers, eq(purchases.supplierId, suppliers.id)).where(eq(purchases.id, id)).get();
  if (!p) return null;
  const lines = db
    .select({ line: purchaseLines, nameAr: items.nameAr, nameEn: items.nameEn, unitCode: items.unitCode, locAr: locations.nameAr, locEn: locations.nameEn })
    .from(purchaseLines)
    .innerJoin(items, eq(purchaseLines.itemId, items.id))
    .innerJoin(locations, eq(purchaseLines.locationId, locations.id))
    .where(eq(purchaseLines.purchaseId, id))
    .all();
  const { extrasJson, ...purchase } = p.p;
  return { ...purchase, extras: JSON.parse(extrasJson) as Extra[], supplierName: p.supplierName, due: round4(p.p.total - p.p.paid), lines: lines.map((l) => ({ ...l.line, nameAr: l.nameAr, nameEn: l.nameEn, unitCode: l.unitCode, location: { nameAr: l.locAr, nameEn: l.locEn } })) };
};

purchasingRouter.get(
  "/",
  requirePerm("purchasing", "view"),
  h((req, res) => {
    const q = parse(z.object({ from: z.string().optional(), to: z.string().optional() }), req.query);
    const rows = db
      .select({ p: purchases, supplierName: suppliers.name })
      .from(purchases)
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .where(and(isNull(purchases.deletedAt), q.from ? gte(purchases.date, q.from) : undefined, q.to ? lte(purchases.date, q.to) : undefined))
      .orderBy(desc(purchases.number))
      .limit(500)
      .all();
    const today = localDate();
    res.json({ rows: rows.map(({ p: { extrasJson, ...p }, supplierName }) => ({ p, supplierName, extraNames: (JSON.parse(extrasJson) as Extra[]).map((x) => x.name) })).map((r) => ({ ...r.p, extraNames: r.extraNames, photo: r.p.photo ? "yes" : "", supplierName: r.supplierName, due: round4(r.p.total - r.p.paid), late: r.p.total - r.p.paid > 0.001 && !!r.p.dueDate && r.p.dueDate < today })) });
  }),
);

purchasingRouter.get(
  "/:id",
  requirePerm("purchasing", "view"),
  h((req, res) => {
    const p = outOf(String(req.params.id));
    if (!p) throw notFound("purchase");
    res.json({ purchase: p });
  }),
);

purchasingRouter.get(
  "/:id/photo",
  requirePerm("purchasing", "view"),
  h((req, res) => {
    const p = db.select({ photo: purchases.photo }).from(purchases).where(eq(purchases.id, String(req.params.id))).get();
    if (!p?.photo) throw notFound("photo");
    res.json({ photo: p.photo });
  }),
);

/** A purchase invoice: stock comes in (one batch per line), average costs update, and any payment leaves a box. */
purchasingRouter.post(
  "/",
  requirePerm("purchasing", "create"),
  h((req, res) => {
    const body = parse(purchaseSchema, req.body);
    const id = newId();
    db.transaction((tx) => {
      const date = localDate();
      assertDayOpen(tx, date);
      const rate = rateFor(body.currency);
      const linesValue = body.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0) + body.extras.reduce((s, x) => s + x.amount, 0);
      if (body.discount > linesValue + 0.001) throw new HttpError(400, "discount_too_big", "The discount is more than the invoice.");
      const total = roundMoney(linesValue - body.discount + body.transport, body.currency);
      if (body.paid > total + 0.001) throw new HttpError(400, "overpaid", "The paid amount is more than the total.");
      if (body.paid > 0 && !body.boxId) throw new HttpError(400, "box_required", "Choose which box the payment comes out of.");
      const supplier = body.supplierId ? tx.select().from(suppliers).where(eq(suppliers.id, body.supplierId)).get() : null;
      const dueDate = body.dueDate ?? (supplier?.paymentTermsDays ? (() => { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate() + supplier.paymentTermsDays); return localDate(d); })() : null);
      const number = nextNumber(tx, purchases, purchases.number);
      // Real cost of each line: its share of the discount and of the transport.
      const factor = linesValue > 0 ? (linesValue - body.discount + body.transport) / linesValue : 1;
      let directUsd = 0;
      const extras = body.extras.map((x): Extra => {
        const item = x.itemId ? tx.select().from(items).where(and(eq(items.id, x.itemId), isNull(items.deletedAt))).get() : null;
        if (x.itemId && !item) throw new HttpError(400, "item_not_found", "A line uses an item that does not exist.");
        // A material with a known cost is already charged by the recipes when it sells: counting it here too would double it.
        if (!item || !(item.avgCostUsd > 0)) directUsd += toUsd(x.amount * factor, body.currency, rate);
        return { ...x, name: item ? item.nameAr || item.nameEn : x.name };
      });
      tx.insert(purchases)
        .values({ id, number, supplierId: body.supplierId ?? null, date, currency: body.currency, fxRate: rate, total, totalUsd: round4(toUsd(total, body.currency, rate)), paid: body.paid, paidFromBoxId: body.boxId ?? null, note: body.note, userId: req.user!.id, supplierRef: body.supplierRef, discount: body.discount, transport: body.transport, dueDate, photo: body.photo, extrasJson: JSON.stringify(extras), directUsd: round4(directUsd) })
        .run();
      const ctx = { userId: req.user!.id, date, refType: "purchase", refId: id };
      const alertPct = getSetting("costing").priceAlertPct;
      for (const l of body.lines) {
        const item = tx.select().from(items).where(and(eq(items.id, l.itemId), isNull(items.deletedAt))).get();
        if (!item) throw new HttpError(400, "item_not_found", "A line uses an item that does not exist.");
        const perPack = l.inPacks ? item.packSize : 1;
        if (l.inPacks && !(perPack > 0)) throw new HttpError(400, "no_pack_size", `${item.nameEn} has no pack size. Set it in Materials.`);
        const qty = round4(l.qty * perPack);
        const unitCostUsd = toUsd((l.unitPrice / perPack) * factor, body.currency, rate);
        if (item.avgCostUsd > 0) {
          const change = ((unitCostUsd - item.avgCostUsd) / item.avgCostUsd) * 100;
          if (Math.abs(change) >= alertPct)
            tx.insert(priceChanges).values({ id: newId(), itemId: item.id, oldCostUsd: item.avgCostUsd, newCostUsd: round4(unitCostUsd), changePct: round4(change), purchaseId: id, businessDate: date }).run();
        }
        const locationId = l.locationId ?? defaultLocation(tx);
        const b = addStock(tx, { itemId: l.itemId, locationId, qty, unitCostUsd, type: "purchase", expiresAt: l.expiresAt ?? null }, ctx);
        tx.insert(purchaseLines).values({ id: newId(), purchaseId: id, itemId: l.itemId, qty, unitPrice: round4(l.unitPrice / perPack), locationId, expiresAt: l.expiresAt ?? null, batchId: b.batchId }).run();
        if (body.supplierId && !item.supplierId) tx.update(items).set({ supplierId: body.supplierId }).where(eq(items.id, item.id)).run();
      }
      if (body.paid > 0 && body.boxId) payFromBox(tx, { boxId: body.boxId, type: "purchase", amount: -body.paid, currency: body.currency, rate, refType: "purchase", refId: id, note: `Purchase #${number}`, userId: req.user!.id, date });
      writeAudit(tx, { userId: req.user!.id, action: "create", entity: "purchase", entityId: id, after: { number, total, currency: body.currency, lines: body.lines.length + body.extras.length, paid: body.paid } });
    });
    res.status(201).json({ purchase: outOf(id) });
  }),
);

/** The written details can be filled in later: the money is recorded on the day, the list when there is time. */
purchasingRouter.put(
  "/:id/note",
  requirePerm("purchasing", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    const { note } = parse(z.object({ note: z.string().trim().max(2000) }), req.body);
    db.transaction((tx) => {
      const p = tx.select({ note: purchases.note }).from(purchases).where(and(eq(purchases.id, id), isNull(purchases.deletedAt))).get();
      if (!p) throw notFound("purchase");
      tx.update(purchases).set({ note, updatedAt: nowIso(), syncedAt: null }).where(eq(purchases.id, id)).run();
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "purchase.note", entityId: id, before: { note: p.note }, after: { note } });
    });
    res.json({ purchase: outOf(id) });
  }),
);

purchasingRouter.post(
  "/:id/pay",
  requirePerm("purchasing", "edit"),
  h((req, res) => {
    const id = String(req.params.id);
    // The money can be dollars or pounds, whatever the invoice was written in.
    const body = parse(z.object({ amount: z.number().positive(), boxId: z.string().min(1), currency: z.enum(["USD", "SYP"]).optional() }), req.body);
    db.transaction((tx) => {
      const p = tx.select().from(purchases).where(and(eq(purchases.id, id), isNull(purchases.deletedAt))).get();
      if (!p) throw notFound("purchase");
      const paidIn = body.currency ?? p.currency;
      const rate = rateFor(p.currency, paidIn);
      const left = p.total - p.paid;
      const inInvoiceCcy = convert(body.amount, paidIn, p.currency, rate);
      // one unit of slack: a whole-pound amount cannot always land exactly on a dollar remainder
      if (inInvoiceCcy > left + (paidIn === p.currency ? 0.001 : p.currency === "USD" ? 0.01 : 1)) throw new HttpError(400, "overpaid", "That is more than what is still due.");
      const date = localDate();
      assertDayOpen(tx, date);
      tx.update(purchases).set({ paid: round4(Math.min(p.total, p.paid + inInvoiceCcy)), updatedAt: nowIso(), syncedAt: null }).where(eq(purchases.id, id)).run();
      payFromBox(tx, { boxId: body.boxId, type: "purchase", amount: -body.amount, currency: paidIn, rate, refType: "purchase", refId: id, note: `Purchase #${p.number}`, userId: req.user!.id, date });
      writeAudit(tx, { userId: req.user!.id, action: "edit", entity: "purchase.payment", entityId: id, after: body });
    });
    res.json({ purchase: outOf(id) });
  }),
);
