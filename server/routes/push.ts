import { and, eq } from "drizzle-orm";
import { Router, type Request } from "express";
import { z } from "zod";
import { db } from "../db/client.js";
import { pushSubscriptions } from "../db/schema.js";
import { h, HttpError, newId, parse } from "../lib/util.js";
import { pushTo, vapidKeys, type PushTarget } from "../services/push.js";

/** Web Push sign-up for staff (req.user) and portal clients (req.portalClient). */
export const pushRouter = Router();

/**
 * Staff and portal share one address, so a phone may hold both logins: the page says which one it is.
 */
const asSchema = z.enum(["staff", "client"]);

function targetOf(req: Request, as: z.infer<typeof asSchema>): PushTarget {
  if (as === "staff" && req.user) return { userId: req.user.id };
  if (as === "client" && req.portalClient) return { clientId: req.portalClient.clientId };
  throw new HttpError(401, "not_logged_in", "Please log in.");
}

/** Push services are public HTTPS servers; never let the server be pointed at itself or the local network. */
function isPushServiceUrl(u: string) {
  try {
    const { protocol, hostname } = new URL(u);
    return protocol === "https:" && hostname.includes(".") && !/^(localhost|[\d.]+|\[.*\])$/i.test(hostname) && !/\.(local|internal|lan)$/i.test(hostname);
  } catch {
    return false;
  }
}
const endpointSchema = z.string().max(1000).refine(isPushServiceUrl, "Not a push service address");

const subscriptionSchema = z.object({
  as: asSchema,
  endpoint: endpointSchema,
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

const ownerOf = (to: PushTarget) => ("userId" in to ? eq(pushSubscriptions.userId, to.userId) : eq(pushSubscriptions.clientId, to.clientId));

/** Public: the key the browser needs to subscribe. */
pushRouter.get(
  "/key",
  h((_req, res) => res.json({ publicKey: vapidKeys().publicKey })),
);

/** One row per device (endpoint): signing in as someone else on the same phone moves it to them. */
pushRouter.post(
  "/subscribe",
  h((req, res) => {
    const b = parse(subscriptionSchema, req.body);
    const to = targetOf(req, b.as);
    const owner = { userId: "userId" in to ? to.userId : null, clientId: "clientId" in to ? to.clientId : null };
    const userAgent = String(req.get("user-agent") ?? "").slice(0, 300);
    db.insert(pushSubscriptions)
      .values({ id: newId(), ...owner, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent })
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { ...owner, p256dh: b.keys.p256dh, auth: b.keys.auth, userAgent } })
      .run();
    res.json({ ok: true });
  }),
);

pushRouter.post(
  "/unsubscribe",
  h((req, res) => {
    const b = parse(z.object({ as: asSchema, endpoint: z.string().max(1000) }), req.body);
    const to = targetOf(req, b.as);
    db.delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.endpoint, b.endpoint), ownerOf(to)))
      .run();
    res.json({ ok: true });
  }),
);

/**
 * The browser replaced a subscription on its own (sw.js pushsubscriptionchange). No cookie there,
 * so the old endpoint, a secret only that device knew, proves whose it was.
 */
pushRouter.post(
  "/renew",
  h((req, res) => {
    const b = parse(z.object({ oldEndpoint: z.string().max(1000), endpoint: endpointSchema, keys: subscriptionSchema.shape.keys }), req.body);
    const old = db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, b.oldEndpoint)).get();
    if (!old) throw new HttpError(404, "not_found", "Unknown subscription.");
    db.transaction((tx) => {
      tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, b.endpoint)).run();
      tx.update(pushSubscriptions).set({ endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth }).where(eq(pushSubscriptions.id, old.id)).run();
    });
    res.json({ ok: true });
  }),
);

/** "Send me a test": answers at once; the notification arrives a moment later. */
pushRouter.post(
  "/test",
  h((req, res) => {
    const b = parse(z.object({ as: asSchema }), req.body ?? {});
    const to = targetOf(req, b.as);
    const devices = db.select({ id: pushSubscriptions.id }).from(pushSubscriptions).where(ownerOf(to)).all().length;
    if (!devices) throw new HttpError(409, "no_devices", "Turn on notifications on this device first.");
    const lang = b.as === "staff" ? req.user!.language : req.portalClient!.language;
    void pushTo(to, {
      title: lang === "en" ? "🔔 Notifications are on" : "🔔 الإشعارات شغّالة",
      body: lang === "en" ? "This is how JJ's will tell you about new orders and updates." : "هيك رح توصلك أخبار الطلبات الجديدة والتحديثات من JJ's.",
      url: b.as === "client" ? "/portal/notifications" : "/",
      tag: `test:${Date.now()}`,
    }).catch(() => undefined);
    res.json({ ok: true, devices });
  }),
);
