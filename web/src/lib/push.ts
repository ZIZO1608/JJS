import { get, post } from "./api";

/** Which login this device's notifications belong to: staff and portal share one address. */
export type PushAs = "staff" | "client";
/** on / off; blocked = the person said no (only the browser or phone settings can undo it); needs-install = iPhone not opened from the Home Screen icon. */
export type PushState = "unsupported" | "needs-install" | "blocked" | "off" | "on";
export type Platform = "ios" | "android" | "desktop";

/** Posted by sw.js to open windows when a push arrives, so the page can ring and refresh. */
export const PUSH_MESSAGE = "jjs:push";

export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function platform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac with a touch screen
  if (/iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/android/i.test(ua)) return "android";
  return "desktop";
}

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function registration() {
  if (!("serviceWorker" in navigator)) return null;
  // main.tsx registers it only in the built app; in development register it here
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js").catch(() => null));
  return reg ? navigator.serviceWorker.ready : null;
}

const currentSubscription = async () => (await registration())?.pushManager.getSubscription() ?? null;

export async function pushState(): Promise<PushState> {
  // On iPhone, web push only exists inside the app opened from the Home Screen (iOS 16.4+).
  if (platform() === "ios" && !isStandalone()) return "needs-install";
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  if (Notification.permission !== "granted") return "off";
  return (await currentSubscription().catch(() => null)) ? "on" : "off";
}

function keyBytes(base64url: string) {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

/** Asks permission (must run from a tap), subscribes this device and tells the server. */
export async function turnOnPush(as: PushAs): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const reg = await registration();
  if (!reg) return "unsupported";
  const key = keyBytes((await get<{ publicKey: string }>("/push/key")).publicKey);
  let sub = await reg.pushManager.getSubscription();
  // made with another server key (e.g. a restored backup): start over or every push is refused
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => undefined);
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await post("/push/subscribe", { as, ...sub.toJSON() });
  return "on";
}

export async function turnOffPush(as: PushAs): Promise<PushState> {
  const sub = await currentSubscription();
  if (sub) {
    await post("/push/unsubscribe", { as, endpoint: sub.endpoint }).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
  }
  return "off";
}

/** On each start: make sure the server still has this device (it may have been restored or moved to another login). */
export async function resyncPush(as: PushAs) {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    const sub = await currentSubscription();
    if (sub) await post("/push/subscribe", { as, ...sub.toJSON() });
  } catch {
    /* next start */
  }
}

export const sendTestPush = (as: PushAs) => post<{ ok: true; devices: number }>("/push/test", { as });

/** Calls fn when sw.js reports a push while this page is open. Returns the cleanup. */
export function onPushMessage(fn: () => void) {
  if (!("serviceWorker" in navigator)) return () => undefined;
  const l = (e: MessageEvent) => (e.data as { type?: string } | null)?.type === PUSH_MESSAGE && fn();
  navigator.serviceWorker.addEventListener("message", l);
  return () => navigator.serviceWorker.removeEventListener("message", l);
}
