import { eq, inArray } from "drizzle-orm";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { db } from "../db/client.js";
import { clients, notifications, pushSubscriptions, users } from "../db/schema.js";
import { getSetting, setSetting } from "../lib/settings.js";

/**
 * Web Push: a phone or computer that allowed notifications gets them even with the app closed.
 * The phone plays its own notification sound; a web page cannot choose another one.
 */

/** Apple refuses keys signed with a localhost / made-up contact, so this must be a real address. */
const SUBJECT = process.env.JJS_PUSH_SUBJECT || "https://jjs.ahmad-zaven.io";
const TTL_SECONDS = 24 * 3600;
const SEND_TIMEOUT_MS = 10_000;

export function vapidKeys() {
  const saved = getSetting("push.vapid");
  if (saved?.publicKey && saved.privateKey) return saved;
  // made once: changing them would cut off every phone that already said yes
  const keys = generateVAPIDKeys();
  setSetting("push.vapid", keys);
  return keys;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

/** Sends to one device. A device that unsubscribed or uninstalled (404/410) is forgotten. Never throws. */
async function sendOne(s: Sub, payload: PushPayload) {
  try {
    await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: SUBJECT, ...vapidKeys() },
      TTL: TTL_SECONDS,
      urgency: "high",
      timeout: SEND_TIMEOUT_MS,
    });
    return true;
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)).run();
    else console.warn("[push] send failed", status ?? (e as Error).message);
    return false;
  }
}

export type PushTarget = { userId: string } | { clientId: string };

const subsOf = (to: PushTarget) =>
  db
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(pushSubscriptions)
    .where("userId" in to ? eq(pushSubscriptions.userId, to.userId) : eq(pushSubscriptions.clientId, to.clientId))
    .all();

/** Sends to every device of one staff user or client. Resolves with how many devices got it. */
export async function pushTo(to: PushTarget, payload: PushPayload) {
  const subs = subsOf(to);
  const results = await Promise.all(subs.map((s) => sendOne(s, payload)));
  return results.filter(Boolean).length;
}

/* ---------- notifications from notifyStaff / notifyClient ---------- */

let queue: string[] = [];

/**
 * Called inside the DB transaction that writes the notification. The push goes out on the next
 * turn of the event loop: by then better-sqlite3's (synchronous) transaction has committed or
 * rolled back, and a rolled-back notification is simply not found and not sent.
 */
export function queuePush(notificationId: string) {
  queue.push(notificationId);
  if (queue.length === 1) setImmediate(flush);
}

function flush() {
  const ids = queue;
  queue = [];
  try {
    const rows = db
      .select({ n: notifications, userLang: users.language, clientLang: clients.receiptLanguage })
      .from(notifications)
      .leftJoin(users, eq(notifications.userId, users.id))
      .leftJoin(clients, eq(notifications.clientId, clients.id))
      .where(inArray(notifications.id, ids))
      .all();
    for (const { n, userLang, clientLang } of rows) {
      const to: PushTarget | null = n.userId ? { userId: n.userId } : n.clientId ? { clientId: n.clientId } : null;
      if (!to) continue;
      const en = (userLang ?? clientLang ?? "ar") === "en";
      const link = n.link || "";
      const url = n.clientId ? (link.startsWith("/portal") ? link : `/portal${link}`) : link || "/";
      void pushTo(to, {
        title: (en ? n.titleEn : n.titleAr) || n.titleAr,
        body: (en ? n.bodyEn : n.bodyAr) || "",
        url,
        tag: `${n.kind}:${n.refId ?? n.id}`,
      }).catch(() => undefined);
    }
  } catch (e) {
    // a push problem must never reach the request that made the notification
    console.warn("[push] could not send", (e as Error).message);
  }
}
