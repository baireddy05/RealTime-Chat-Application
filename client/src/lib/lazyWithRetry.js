// Lazy import with one retry for flaky networks / mid-deploy chunk 404s,
// plus memoized `.preload()` so hovering/opening menus warms chunks ahead of clicks.
import { lazy } from "react";

export const lazyWithRetry = (importer) => {
  let cachedPromise = null;

  const load = () => {
    if (!cachedPromise) {
      cachedPromise = importer().catch(async (err) => {
        cachedPromise = null;
        await new Promise((r) => setTimeout(r, 800));
        try {
          const mod = await importer();
          cachedPromise = Promise.resolve(mod);
          return mod;
        } catch (err2) {
          console.error("[lazyWithRetry] chunk failed twice:", err2?.message || err2);
          throw err;
        }
      });
    }
    return cachedPromise;
  };

  const Component = lazy(load);
  Component.preload = load;
  return Component;
};

/**
 * Best-effort background warmer for a list of lazyWithRetry components.
 */
export const preloadLazyComponents = (components) => {
  for (let i = 0; i < components.length; i++) {
    try {
      components[i]?.preload?.();
    } catch {}
  }
};

export default lazyWithRetry;
