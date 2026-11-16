/*
 * Habit offline shell.
 *
 * Design rule: this worker caches CODE, never DATA.
 *
 * A habit tracker holds the record of someone's life. Anything a cache could
 * serve to the wrong person — an HTML document containing habit names, any
 * /api response — is left alone entirely. The session cookie is httpOnly and
 * unreadable from here anyway, so a cached document would be a document from
 * whoever used this browser last. That is not a trade worth making to save a
 * few hundred milliseconds.
 *
 * What is cached is the immutable, content-hashed build output under
 * /_next/static, plus a static fallback page. Nothing else.
 */

const VERSION = "habit-shell-v1";
// Other first-party apps are served from this same origin and may keep their
// own Cache Storage entries. Only this app's old caches may be removed: a
// blanket delete of every unknown key would silently break a neighbour's
// offline shell the next time this worker activates.
const CACHE_PREFIX = "habit-";
const SHELL_CACHE = `${VERSION}-shell`;
const STATIC_CACHE = `${VERSION}-static`;
const OFFLINE_URL = "/offline.html";

const SHELL_ASSETS = [OFFLINE_URL, "/logo.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      // A failed precache must not block activation; the fetch handler can
      // still fill the cache on first use.
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // Drop this app's caches from earlier versions, so a deploy does
            // not serve a stale bundle against a new document. Foreign caches
            // are left alone: sharing an origin does not grant ownership.
            .filter((key) => key.startsWith(CACHE_PREFIX) && !key.startsWith(VERSION))
            .map((key) => caches.delete(key)),
        ),
      )
      // Deliberately no clients.claim(): taking over an already-open tab would
      // change which responses it receives mid-session.
      .then(() => undefined),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  // Writes pass straight through and are never intercepted, so an offline
  // queue replay is untouched by any of this.
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  // Cross-origin requests are left entirely alone.
  if (url.origin !== self.location.origin) return;

  // The user's own data is never served from cache, under any condition.
  if (url.pathname.startsWith("/api/")) return;

  // Navigations: always try the network first. When it fails, show the static
  // shell, which explains the situation rather than pretending to have data.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match(OFFLINE_URL).then((cached) => cached ?? Response.error()),
      ),
    );
    return;
  }

  // Build output is content-hashed and immutable, so cache-first is safe.
  if (url.pathname.startsWith("/_next/static/") || url.pathname === "/logo.svg") {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ??
          fetch(request).then((response) => {
            if (response.ok && response.type === "basic") {
              const copy = response.clone();
              void caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});