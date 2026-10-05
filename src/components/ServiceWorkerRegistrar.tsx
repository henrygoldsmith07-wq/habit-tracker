"use client";

import { useEffect } from "react";

/**
 * Registers the offline shell.
 *
 * Production only. In development a cached bundle is actively confusing, and
 * registering during the browser test suite would put a cache in front of the
 * very replay path those tests are trying to observe.
 *
 * The worker itself never caches habit data — see `public/sw.js`. This exists
 * only so the app still opens (with an honest explanation) when the network is
 * gone, rather than showing a browser error page.
 */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // No offline shell is better than a broken one. The app works
        // online regardless, so this is deliberately silent.
      });
    };

    // Registering during load competes with the app's own data fetch.
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });

    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}