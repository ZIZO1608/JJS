import fs from "node:fs";
import path from "node:path";
import compression from "compression";
import cookieParser from "cookie-parser";
import express from "express";
import { WEB_DIST_DIR } from "./env.js";
import { hideCosts, sessionMiddleware } from "./lib/auth.js";
import { clientSessionMiddleware } from "./lib/clientAuth.js";
import { errorHandler, HttpError } from "./lib/util.js";
import { auditRouter } from "./routes/audit.js";
import { authRouter } from "./routes/auth.js";
import { backupsRouter } from "./routes/backups.js";
import { resetRouter } from "./routes/reset.js";
import { fxRouter } from "./routes/fx.js";
import { lookupsRouter } from "./routes/lookups.js";
import { rolesRouter } from "./routes/roles.js";
import { settingsRouter } from "./routes/settings.js";
import { taxesRouter } from "./routes/taxes.js";
import { usersRouter } from "./routes/users.js";
import { clientsRouter } from "./routes/clients.js";
import { costingRouter } from "./routes/costing.js";
import { daysRouter } from "./routes/days.js";
import { assetsRouter, expensesRouter } from "./routes/expenses.js";
import { menuRouter } from "./routes/menu.js";
import { moneyRouter } from "./routes/money.js";
import { ordersRouter } from "./routes/orders.js";
import { cashierRouter } from "./routes/cashier.js";
import { peopleRouter } from "./routes/people.js";
import { purchasingRouter } from "./routes/purchasing.js";
import { reportsRouter } from "./routes/reports.js";
import { stockRouter } from "./routes/stock.js";
import { systemRouter } from "./routes/system.js";
import { wholesaleRouter } from "./routes/wholesale.js";
import { portalRouter } from "./routes/portal.js";
import { publicRouter } from "./routes/public.js";
import { publicReceiptRouter } from "./routes/publicReceipt.js";
import { pushRouter } from "./routes/push.js";
import { notificationsRouter, requestsRouter } from "./routes/requests.js";
import { undoRouter } from "./routes/undo.js";

const cleanHost = (v: string | undefined) => (v ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

/**
 * One server, three addresses: the public menu (e.g. jjs-sy.com), the staff dashboard (dashboard.jjs-sy.com) and
 * the client portal (portal.jjs-sy.com). Each address opens its own part, and a link to another part is sent to
 * the right address. With no JJS_*_HOST set (or on any other address) nothing changes.
 */
function siteHosts(): express.RequestHandler {
  const menu = cleanHost(process.env.JJS_MENU_HOST);
  const portal = cleanHost(process.env.JJS_PORTAL_HOST);
  const dash = cleanHost(process.env.JJS_DASHBOARD_HOST);
  // files and data every part needs, on every address
  const shared = /^\/(api|assets|r)(\/|$)|^\/(sw\.js|[\w.-]+\.(webmanifest|png|ico|svg|txt|json))$/;
  return (req, res, next) => {
    if (!menu && !portal && !dash) return next();
    if ((req.method !== "GET" && req.method !== "HEAD") || shared.test(req.path)) return next();
    const host = cleanHost(req.hostname);
    const to = (h: string, path: string) => res.redirect(302, `${req.protocol}://${h}${path}`);
    const qs = req.originalUrl.slice(req.path.length);
    if (menu && host === `www.${menu}`) return to(menu, req.originalUrl);
    const isMenu = req.path === "/menu" || req.path === "/menu/";
    const isPortal = req.path === "/portal" || req.path.startsWith("/portal/");
    if (menu && host === menu) {
      if (req.path === "/") return res.redirect(302, `/menu${qs}`);
      if (isMenu) return next();
      if (isPortal && portal) return to(portal, req.originalUrl);
      if (dash) return to(dash, req.originalUrl);
      return next();
    }
    if (portal && host === portal) {
      if (req.path === "/") return res.redirect(302, `/portal${qs}`);
      if (isPortal) return next();
      if (isMenu && menu) return to(menu, req.originalUrl);
      if (dash) return to(dash, req.originalUrl);
      return next();
    }
    if (dash && host === dash) {
      if (isMenu && menu) return to(menu, req.originalUrl);
      if (isPortal && portal) return to(portal, req.originalUrl);
    }
    next();
  };
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Basic browser protections: no guessing file types, no framing by other sites, no leaking our addresses.
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "SAMEORIGIN");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });
  // Online, Coolify's proxy ends HTTPS in front of us; trust its X-Forwarded-* headers.
  if (process.env.JJS_TRUST_PROXY === "1") app.set("trust proxy", 1);
  // Slow connections: gzip every answer (JSON shrinks ~10×), and serve the built files before any session lookup.
  app.use(compression({ threshold: 1024 }));
  const hasWeb = fs.existsSync(path.join(WEB_DIST_DIR, "index.html"));
  if (hasWeb) {
    // the Assets page used to live at /assets, the same name as the build folder: send old links to its new address
    app.get("/assets", (_req, res) => res.redirect(302, "/fixed-assets"));
    // file names carry a content hash, so the browser may keep them for a year
    app.use("/assets", express.static(path.join(WEB_DIST_DIR, "assets"), { immutable: true, maxAge: "365d" }));
    // a file from an older version: a plain 404 (the page then reloads itself), never the app page
    app.use("/assets", (_req, res) => res.status(404).end());
  }
  app.use(siteHosts());
  app.use(express.json({ limit: "6mb" }));
  app.use(cookieParser());
  app.use(sessionMiddleware);
  app.use(clientSessionMiddleware);

  const api = express.Router();
  api.use(hideCosts);
  api.get("/health", (_req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  api.use("/auth", authRouter);
  api.use("/users", usersRouter);
  api.use("/roles", rolesRouter);
  api.use("/audit", auditRouter);
  api.use("/settings", settingsRouter);
  api.use("/lookups", lookupsRouter);
  api.use("/fx", fxRouter);
  api.use("/taxes", taxesRouter);
  api.use("/backups", backupsRouter);
  api.use("/reset", resetRouter);
  api.use("/menu", menuRouter);
  api.use("/stock", stockRouter);
  api.use("/purchases", purchasingRouter);
  api.use("/costing", costingRouter);
  api.use("/clients", clientsRouter);
  api.use("/orders", ordersRouter);
  api.use("/cashier", cashierRouter);
  api.use("/money", moneyRouter);
  api.use("/days", daysRouter);
  api.use("/expenses", expensesRouter);
  api.use("/assets", assetsRouter);
  api.use("/people", peopleRouter);
  api.use("/reports", reportsRouter);
  api.use("/system", systemRouter);
  api.use("/portal", portalRouter);
  api.use("/public/receipts", publicReceiptRouter);
  api.use("/public", publicRouter);
  api.use("/requests", requestsRouter);
  api.use("/notifications", notificationsRouter);
  api.use("/undo", undoRouter);
  api.use("/push", pushRouter);
  api.use(wholesaleRouter);
  api.use((_req, _res, next) => next(new HttpError(404, "not_found", "No such API route.")));
  app.use("/api", api);

  // Built web app (production / desktop). In development Vite serves it and proxies /api here.
  if (hasWeb) {
    app.use(
      express.static(WEB_DIST_DIR, {
        index: false,
        maxAge: "1h",
        // the page and the service worker must always be checked, or an old version sticks
        setHeaders: (res, file) => /(index\.html|sw\.js|\.webmanifest)$/.test(file) && res.setHeader("Cache-Control", "no-cache"),
      }),
    );
    app.get("*", (_req, res) => res.setHeader("Cache-Control", "no-cache").sendFile(path.join(WEB_DIST_DIR, "index.html")));
  }

  app.use(errorHandler);
  return app;
}
