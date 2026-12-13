// Makes the web app installable and opens it fast, and shows Web Push notifications. Data (/api) always comes from the server.
const CACHE = "jjs-shell-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;

  // Pages: newest from the server; the last copy only when the server can't be reached.
  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put("/", copy));
          return res;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  // Built files have a hash in their name, so a cached copy is always right.
  if (url.pathname.startsWith("/assets/")) {
    e.respondWith(
      caches.match(e.request).then(
        (hit) =>
          hit ||
          fetch(e.request).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(CACHE).then((c) => c.put(e.request, copy));
            }
            return res;
          }),
      ),
    );
  }
});

// ---------- Web Push ----------
// A web app can't pick its own sound: the phone plays its normal notification sound (silent: false).
self.addEventListener("push", (e) => {
  let p = {};
  try {
    p = e.data ? e.data.json() : {};
  } catch {
    p = { body: e.data ? e.data.text() : "" };
  }
  const title = p.title || "JJ's";
  const url = p.url || "/";
  e.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: p.body || "",
        icon: "/icon-192.png",
        badge: "/favicon.png",
        vibrate: [200, 100, 200, 100, 300],
        // a tag is required for renotify; each new one still rings even if an older one is on screen
        tag: p.tag || "jjs",
        renotify: true,
        silent: false,
        requireInteraction: false,
        lang: /[\u0600-\u06FF]/.test(title) ? "ar" : "en",
        dir: "auto",
        data: { url },
      }),
      // An open copy of the app refreshes its bell and plays its own chime.
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => list.forEach((c) => c.postMessage({ type: "jjs:push", url }))),
    ]),
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  const portal = new URL(url).pathname.startsWith("/portal");
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // reuse a window of the same app (staff or portal) when one is open
      const same = list.find((c) => new URL(c.url).pathname.startsWith("/portal") === portal);
      if (same) {
        return same.focus().then((c) => (c && "navigate" in c ? c.navigate(url) : undefined)).catch(() => self.clients.openWindow(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});

// The browser renewed the subscription by itself: tell the server, the old address proves whose it was.
self.addEventListener("pushsubscriptionchange", (e) => {
  const old = e.oldSubscription;
  e.waitUntil(
    (async () => {
      const opts = old ? old.options : null;
      const sub = e.newSubscription || (opts ? await self.registration.pushManager.subscribe(opts) : null);
      if (!old || !sub) return;
      await fetch("/api/push/renew", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ oldEndpoint: old.endpoint, ...sub.toJSON() }),
      });
    })().catch(() => undefined),
  );
});
