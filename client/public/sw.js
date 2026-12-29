// Pulse Messenger Service Worker: Web Push, offline shell & runtime caching.
// NOTE: __BUILD_ID__ is replaced with the git SHA / timestamp at build time
// (see scripts/stamp-sw-dist.js) so every deploy gets a fresh cache and old
// cached shells can never mix with new hashed chunks across releases.

try {
  importScripts("/e2ee-sw-crypto.js");
} catch {}

const CACHE_NAME = "pulse-cache-__BUILD_ID__";
const EMOJI_CACHE_NAME = "pulse-emoji-cache-v1";
const EMOJI_CDN_ORIGIN = "https://cdn.jsdelivr.net";
const EMOJI_CDN_PREFIX = "/npm/emoji-datasource-apple@16.0.0/img/apple/64/";
const EMOJI_CACHE_LIMIT = 400;
const STATIC_ASSETS = ["/", "/index.html", "/offline.html", "/favicon.png", "/manifest.json", "/e2ee-sw-crypto.js", "/fonts/jakarta.woff2", "/fonts/symbols.woff2"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== EMOJI_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

const isApiRequest = (url) =>
  url.pathname.startsWith("/api/") || url.pathname.startsWith("/socket.io/");

const isEmojiAsset = (url) =>
  url.origin === EMOJI_CDN_ORIGIN && url.pathname.startsWith(EMOJI_CDN_PREFIX);

const isStaticAsset = (url) =>
  url.origin === self.location.origin &&
  url.pathname !== "/sw.js" &&
  /\.(js|css|png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|json)$/i.test(url.pathname);

const isImmutableHashedAsset = (url) =>
  url.origin === self.location.origin &&
  /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css|png|jpg|jpeg|webp|svg|woff2?)$/i.test(url.pathname);

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // API + realtime traffic must never be cached
  if (isApiRequest(url)) return;

  // Version-pinned Apple/WhatsApp-style emoji PNGs: immutable cache-first
  if (isEmojiAsset(url)) {
    event.respondWith(
      caches.open(EMOJI_CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          if (cached) return cached;
          return fetch(request).then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              cache.put(request, copy).then(async () => {
                try {
                  const keys = await cache.keys();
                  if (keys.length > EMOJI_CACHE_LIMIT) {
                    await cache.delete(keys[0]);
                  }
                } catch {}
              }).catch(() => {});
            }
            return res;
          });
        })
      )
    );
    return;
  }

  // Navigations: network first, fall back to cached shell, then offline page
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          // Never poison the shell with error pages.
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy)).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          caches.match("/index.html").then((cached) => cached || caches.match("/offline.html"))
        )
    );
    return;
  }

  // Versioned static assets: immutable cache-first for Vite content-hashed chunks
  // (avoids redundant background refetches on every reload), stale-while-revalidate otherwise.
  // Media excluded (mp3/wav/webm/mp4) — never cache voice notes/calls.
  if (isStaticAsset(url)) {
    if (/\.(mp3|wav|webm|mp4)$/i.test(url.pathname)) return;
    if (isImmutableHashedAsset(url)) {
      event.respondWith(
        caches.open(CACHE_NAME).then((cache) =>
          cache.match(request).then((cached) => {
            if (cached) return cached;
            return fetch(request).then((res) => {
              if (res && res.ok) {
                const copy = res.clone();
                cache.put(request, copy).then(async () => {
                  try {
                    const keys = await cache.keys();
                    if (keys.length > 140) await cache.delete(keys[0]);
                  } catch {}
                }).catch(() => {});
              }
              return res;
            });
          })
        )
      );
      return;
    }
    event.respondWith(
      caches.match(request).then((cached) => {
        const network = fetch(request)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then(async (cache) => {
                try {
                  await cache.put(request, copy);
                  // LRU cap ~120 entries.
                  const keys = await cache.keys();
                  if (keys.length > 120) {
                    await cache.delete(keys[0]);
                  }
                } catch {}
              }).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || network;
      })
    );
  }
});

// Web Push event listener
self.addEventListener("push", (event) => {
  let data = {
    title: "Pulse Messenger",
    body: "New encrypted message received",
    url: "/",
  };

  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data.body = event.data.text();
    }
  }

  const isCall = data?.data?.type === "call" || data?.type === "call";
  const isV2 = String(data?.data?.e2eeV) === "2" || String(data?.data?.e2eeV) === "2g";
  const tag = isCall
    ? `pulse-call-${data?.data?.callerId || data?.callerId || "unknown"}`
    : `pulse-chat-${data?.data?.chatType || "dm"}-${data?.data?.chatId || "unknown"}`;

  event.waitUntil(
    (async () => {
      let body = data.body || (isCall ? "Incoming call" : "New activity in Pulse Messenger");
      if (isV2 && self.PulseE2eeSw?.resolveV2PushBody) {
        body = await self.PulseE2eeSw.resolveV2PushBody(data);
      } else if (isV2) {
        body = "New encrypted message";
      }

      const options = {
        body,
        icon: data.icon || "/favicon.png",
        badge: data.badge || "/favicon.png",
        vibrate: isCall ? [300, 100, 300, 100, 300] : [150, 80, 150],
        tag,
        renotify: true,
        requireInteraction: isCall,
        data: {
          url: data.url || pushTargetUrl(data?.data || data),
          ...(data?.data || {}),
        },
        actions: [
          { action: "open", title: isCall ? "Open App" : "Open" },
          { action: "dismiss", title: "Dismiss" },
        ],
      };
      return self.registration.showNotification(data.title, options);
    })()
  );
});

// Deep-link target derived from the push payload when the sender didn't
// include an explicit url: ?chat=<type>:<id> or ?callFrom=<userId>.
function pushTargetUrl(d) {
  try {
    if (!d) return "/";
    if (d.type === "update" || d.chatId === "app_updates") {
      return "/?settings=updates";
    }
    if (d.type === "message" && d.chatId) {
      return `/?chat=${encodeURIComponent(`${d.chatType || "user"}:${d.chatId}`)}`;
    }
    if (d.type === "call" && d.callerId) {
      return `/?callFrom=${encodeURIComponent(d.callerId)}`;
    }
    return d.url || "/";
  } catch {
    return "/";
  }
}

// Handle notification click
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  if (event.action === "dismiss") {
    return;
  }

  const notifData = event.notification?.data || null;
  const targetUrl = pushTargetUrl(notifData);

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      // Prefer a tab already on the target conversation
      try {
        const target = new URL(targetUrl, self.location.origin);
        const targetChat = target.searchParams.get("chat");
        for (const client of windowClients) {
          const clientUrl = new URL(client.url);
          if (
            targetChat &&
            clientUrl.pathname === target.pathname &&
            clientUrl.searchParams.get("chat") === targetChat &&
            "focus" in client
          ) {
            if (client.postMessage) {
              client.postMessage({ type: "pulse:push-open", url: targetUrl, data: notifData });
            }
            return client.focus();
          }
        }
      } catch {}
      for (const client of windowClients) {
        if ("focus" in client) {
          if (client.postMessage) {
            client.postMessage({ type: "pulse:push-open", url: targetUrl, data: notifData });
          }
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
