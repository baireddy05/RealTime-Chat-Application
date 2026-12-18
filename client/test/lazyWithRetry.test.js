import test from "node:test";
import assert from "node:assert/strict";
import { createElement, Suspense } from "react";
import { renderToString } from "react-dom/server";
import { lazyWithRetry, preloadLazyComponents } from "../src/lib/lazyWithRetry.js";

test("background imports share idle slots, yield to input and respect cancellation", async (t) => {
  const requests = [];
  const calls = [];
  const component = name => ({ preload: async () => { calls.push(name); } });
  const a = component("settings");
  const b = component("media");
  const c = component("profile");
  const idle = (ms) => requests.shift()({ timeRemaining: () => ms });
  globalThis.window = { requestIdleCallback: fn => requests.push(fn) };
  t.after(() => { delete globalThis.window; });
  const cancel = preloadLazyComponents([a, b]);
  preloadLazyComponents([a, c]);
  assert.deepEqual(calls, []);
  assert.equal(requests.length, 1);
  idle(0);
  assert.deepEqual(calls, []);
  idle(12);
  assert.deepEqual(calls, ["settings"]);
  cancel();
  await new Promise(resolve => setImmediate(resolve));
  idle(12);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["settings", "profile"]);
  assert.equal(requests.length, 0);
});

test("a warmed screen renders on its first pass without mounting the loading layer", async () => {
  let loads = 0;
  const Panel = lazyWithRetry(async () => {
    loads++;
    return { default: ({ title }) => createElement("h2", null, title) };
  });
  await Panel.preload();
  const html = renderToString(createElement(Suspense, { fallback: "Loading" },
    createElement(Panel, { title: "Settings" })));
  assert.match(html, /<h2>Settings<\/h2>/);
  assert.doesNotMatch(html, /Loading/);
  assert.equal(loads, 1);
});

test("a failed speculative import can be tried again after the network recovers", async () => {
  let attempts = 0;
  const Panel = lazyWithRetry(async () => {
    if (++attempts <= 2) throw new Error("offline");
    return { default: () => "Recovered" };
  });
  await assert.rejects(Panel.preload(), /offline/);
  await Panel.preload();
  assert.equal(renderToString(createElement(Panel)), "Recovered");
  assert.equal(attempts, 3);
});
