import os from "node:os";
import { and, eq, isNull } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { loadDemoData } from "../db/demo.js";
import { cashBoxes, employees } from "../db/schema.js";
import { writeAudit } from "../lib/audit.js";
import { requireAuth, requirePerm } from "../lib/auth.js";
import { getSetting, setSetting } from "../lib/settings.js";
import { moneyDisplay } from "../services/fx.js";
import { DATA_DIR, PORT } from "../env.js";
import { h, HttpError, newId, parse } from "../lib/util.js";
import { pendingCount, syncNow } from "../services/sync.js";

export const systemRouter = Router();

/** Settings every screen needs: currency, loyalty rule, delivery fee, printing sizes. */
systemRouter.get(
  "/app-settings",
  requireAuth,
  h((_req, res) => res.json({ display: moneyDisplay(), defaultCurrency: getSetting("currency.default"), loyalty: getSetting("loyalty"), orders: getSetting("orders"), costing: getSetting("costing"), printing: getSetting("printing"), business: getSetting("business") })),
);

const loyaltySchema = z.object({ enabled: z.boolean(), buyQty: z.number().int().min(1).max(10_000), freeQty: z.number().int().min(1).max(1000) });
const ordersSchema = z.object({
  defaultDeliveryFee: z.number().min(0),
  allowStacking: z.boolean(),
  defaultPaymentTermsDays: z.number().int().min(0).max(365).default(7),
  defaultReturnAction: z.enum(["restock", "waste"]).default("waste"),
});
const costingSchema = z.object({ targetMarginPct: z.number().min(0).max(99), priceAlertPct: z.number().min(0).max(100).default(5) });
const printingSchema = z.object({
  receiptWidthMm: z.union([z.literal(58), z.literal(80)]),
  labelWidthMm: z.number().min(20).max(120),
  labelHeightMm: z.number().min(15).max(120),
  receiptFooterAr: z.string().max(120),
  receiptFooterEn: z.string().max(120),
  invoiceSize: z.enum(["thermal", "a4"]).default("thermal"),
  labelOffsetXMm: z.number().min(-15).max(15).default(0),
  labelOffsetYMm: z.number().min(-15).max(15).default(0),
  labelPaddingMm: z.number().min(0).max(8).default(1.2),
  receiptSideMm: z.number().min(0).max(25).default(4),
  receiptOffsetXMm: z.number().min(-15).max(15).default(0),
  receiptWhatsapp: z.string().trim().max(30).default(""),
  receiptSocial: z.string().trim().max(60).default(""),
  receiptQr: z.boolean().default(true),
  receiptLinkQr: z.boolean().default(true),
  receiptLinkBase: z
    .string()
    .trim()
    .max(200)
    .refine((v) => v === "" || /^(https?:\/\/)?[a-z0-9.-]+(:\d+)?(\/\S*)?$/i.test(v), "Use an address like https://jjs.example.com")
    .default(""),
});

for (const [key, schema] of [
  ["loyalty", loyaltySchema],
  ["orders", ordersSchema],
  ["printing", printingSchema],
  ["costing", costingSchema],
] as const) {
  systemRouter.put(
    `/settings/${key}`,
    requirePerm("settings", "edit"),
    h((req, res) => {
      const body = parse(schema, req.body);
      const before = getSetting(key);
      setSetting(key, body as never);
      writeAudit(db, { userId: req.user!.id, action: "edit", entity: `settings.${key}`, before, after: body });
      res.json(body);
    }),
  );
}

/** The public menu page: on/off, prices, WhatsApp number and the page texts. */
const publicMenuSchema = z.object({
  enabled: z.boolean(),
  showPrices: z.boolean(),
  whatsapp: z
    .string()
    .trim()
    .transform((s) => s.replace(/[^\d]/g, "").replace(/^00/, ""))
    .refine((s) => s === "" || (s.length >= 8 && s.length <= 15), "Write the number with the country code, e.g. 963 9xx xxx xxx"),
  heroTitleAr: z.string().trim().max(120),
  heroTitleEn: z.string().trim().max(120),
  heroSubtitleAr: z.string().trim().max(240),
  heroSubtitleEn: z.string().trim().max(240),
  aboutAr: z.string().trim().max(800),
  aboutEn: z.string().trim().max(800),
  hoursAr: z.string().trim().max(200),
  hoursEn: z.string().trim().max(200),
  instagram: z.string().trim().max(200).refine((s) => s === "" || /^https:\/\//.test(s), "Paste the full link (https://…)"),
  facebook: z.string().trim().max(200).refine((s) => s === "" || /^https:\/\//.test(s), "Paste the full link (https://…)"),
  mapUrl: z.string().trim().max(500).refine((s) => s === "" || /^https:\/\//.test(s), "Paste the full link (https://…)"),
});
systemRouter.get(
  "/public-menu",
  requirePerm("settings", "view"),
  h((_req, res) => res.json(getSetting("publicMenu"))),
);
systemRouter.put(
  "/public-menu",
  requirePerm("settings", "edit"),
  h((req, res) => {
    const body = parse(publicMenuSchema, req.body);
    const before = getSetting("publicMenu");
    setSetting("publicMenu", body);
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "settings.publicMenu", before, after: body });
    res.json(body);
  }),
);

/**
 * The roll in the shared label/receipt printer. Anyone who prints can say they swapped it,
 * so it only needs a login, not settings rights.
 */
systemRouter.get(
  "/printer-roll",
  requireAuth,
  h((_req, res) => res.json(getSetting("printing.roll"))),
);
systemRouter.put(
  "/printer-roll",
  requireAuth,
  h((req, res) => {
    const { roll } = parse(z.object({ roll: z.enum(["label", "receipt"]) }), req.body);
    const value = { roll, changedAt: new Date().toISOString(), changedBy: req.user!.name };
    setSetting("printing.roll", value);
    res.json(value);
  }),
);

/** Network: let the admin's phone on the same Wi-Fi open the system. */
systemRouter.get(
  "/network",
  requirePerm("settings", "view"),
  h((_req, res) => {
    const addresses = Object.values(os.networkInterfaces())
      .flat()
      .filter((a): a is os.NetworkInterfaceInfo => !!a && a.family === "IPv4" && !a.internal)
      .map((a) => `http://${a.address}:${PORT}`);
    res.json({ ...getSetting("network"), addresses, port: PORT, dataDir: DATA_DIR, listeningOnLan: process.env.JJS_LAN_ACTIVE === "1", online: ONLINE });
  }),
);
systemRouter.put(
  "/network",
  requirePerm("settings", "edit"),
  h((req, res) => {
    const body = parse(z.object({ lanAccess: z.boolean() }), req.body);
    setSetting("network", body);
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "settings.network", after: body });
    res.json({ ...body, restartNeeded: true });
  }),
);

/**
 * Restart the shop so a pending restore or the phone-access setting applies.
 * Only the desktop server can restart itself (it sets globalThis.__jjsRestart).
 */
systemRouter.post(
  "/restart",
  requirePerm("settings", "edit"),
  h((req, res) => {
    const restart = (globalThis as { __jjsRestart?: () => void }).__jjsRestart;
    if (!restart) throw new HttpError(409, "restart_unavailable", "Stop the server and start it again to apply this.");
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "system.restart" });
    res.json({ ok: true });
    setTimeout(restart, 500);
  }),
);

/** Cloud sync (Supabase). The key is write-only: it is never sent back to the screen. */
systemRouter.get(
  "/sync",
  requirePerm("settings", "view"),
  h((_req, res) => {
    const cfg = getSetting("sync");
    res.json({ enabled: cfg.enabled, supabaseUrl: cfg.supabaseUrl, hasKey: !!cfg.serviceKey, status: getSetting("sync.status"), pending: pendingCount() });
  }),
);
systemRouter.put(
  "/sync",
  requirePerm("settings", "edit"),
  h((req, res) => {
    const body = parse(z.object({ enabled: z.boolean(), supabaseUrl: z.string().trim().url().or(z.literal("")), serviceKey: z.string().max(500).optional() }), req.body);
    const before = getSetting("sync");
    setSetting("sync", { enabled: body.enabled, supabaseUrl: body.supabaseUrl, serviceKey: body.serviceKey ?? before.serviceKey });
    writeAudit(db, { userId: req.user!.id, action: "edit", entity: "settings.sync", after: { enabled: body.enabled, supabaseUrl: body.supabaseUrl } });
    res.json({ ok: true });
  }),
);
systemRouter.post(
  "/sync/run",
  requirePerm("settings", "edit"),
  h(async (_req, res) => res.json(await syncNow())),
);

/** The online server (Docker image) holds the real shop: sample data is for trying things on a laptop copy. */
const ONLINE = process.env.JJS_ONLINE === "1";

/** Load the sample menu, stock and clients (only on an empty system, never on the online server). */
systemRouter.post(
  "/demo-data",
  requirePerm("settings", "edit"),
  h((req, res) => {
    if (ONLINE) throw new HttpError(403, "sample_data_online", "Sample data cannot be loaded on the online server: it would mix with the shop's real data.");
    const out = db.transaction((tx) => {
      const r = loadDemoData(tx, req.user!.id);
      if (r.loaded) {
        // the sample delivery person gets a cash box
        const rep = tx.select().from(employees).where(eq(employees.isDeliveryRep, true)).get();
        if (rep && !tx.select().from(cashBoxes).where(and(eq(cashBoxes.employeeId, rep.id), isNull(cashBoxes.deletedAt))).get())
          tx.insert(cashBoxes).values({ id: newId(), nameAr: `نقد مع ${rep.name}`, nameEn: `Cash with ${rep.name}`, kind: "rep", currency: getSetting("currency.default"), employeeId: rep.id }).run();
        writeAudit(tx, { userId: req.user!.id, action: "create", entity: "system.demo_data" });
      }
      return r;
    });
    res.json(out);
  }),
);
