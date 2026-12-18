import { createElement, use } from "react";

// Share the same in-flight import across background warmup and user opens.
// A fulfilled Promise still resolves on a microtask. Retain the actual module
// so a warm first open never commits a Suspense fallback or its animation.
export const lazyWithRetry = (importer) => {
  let pendingImport;
  let loaded;

  const load = () => {
    pendingImport ??= importer().catch(async () => {
      await new Promise(resolve => setTimeout(resolve, 800));
      return importer();
    }).then(module => {
      loaded = module;
      return module;
    });
    return pendingImport;
  };

  function Component(props) {
    const module = loaded || use(load());
    return createElement(module.default, props);
  }
  Component.preload = () => {
    const request = load();
    // An offline hover must not cache a rejection until the next app launch.
    request.catch(() => {
      if (pendingImport === request) pendingImport = undefined;
    });
    return request;
  };
  return Component;
};

// All mounted screens share one queue. Keep speculative imports out of
// pointer handlers and never start a batch of module evaluations together.
// Explicit opens still go directly through load() and its cached promise.
const pending = new Map();
let scheduled = false;

function scheduleNext() {
  if (scheduled || !pending.size) return;
  scheduled = true;
  const run = async (deadline) => {
    try {
      if (!pending.size || (deadline && deadline.timeRemaining() < 4)) return;
      const component = pending.keys().next().value;
      pending.delete(component);
      await component.preload();
    } catch {
      // A failed warmup must not prevent other screens from loading.
    } finally {
      scheduled = false;
      scheduleNext();
    }
  };
  if (window.requestIdleCallback) window.requestIdleCallback(run);
  else setTimeout(run, 120);
}

export function preloadLazyComponents(components) {
  for (const component of components) {
    pending.set(component, (pending.get(component) || 0) + 1);
  }
  scheduleNext();
  return () => {
    for (const component of components) {
      const count = pending.get(component);
      if (count > 1) pending.set(component, count - 1);
      else pending.delete(component);
    }
  };
}

export default lazyWithRetry;
