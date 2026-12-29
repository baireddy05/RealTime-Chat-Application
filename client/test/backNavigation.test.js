import test from "node:test";
import assert from "node:assert/strict";
import { shouldHandleEscapeEvent, BackNavigationManager } from "../src/lib/backNavigation.js";

test("shouldHandleEscapeEvent allows plain Escape when no native dialog is open", () => {
  const event = { key: "Escape", defaultPrevented: false, isComposing: false, repeat: false };
  assert.equal(shouldHandleEscapeEvent(event, { hasOpenDialog: false }), true);
});

test("shouldHandleEscapeEvent ignores non-Escape, prevented, composing, repeat, modified, and open-dialog cases", () => {
  const base = { key: "Escape", defaultPrevented: false, isComposing: false, repeat: false };
  assert.equal(shouldHandleEscapeEvent({ ...base, key: "Enter" }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, defaultPrevented: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, isComposing: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, repeat: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, ctrlKey: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, altKey: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent({ ...base, metaKey: true }, { hasOpenDialog: false }), false);
  assert.equal(shouldHandleEscapeEvent(base, { hasOpenDialog: true }), false);
  assert.equal(shouldHandleEscapeEvent(null, { hasOpenDialog: false }), false);
});

test("BackNavigationManager handleKeyDown pops only topmost overlay and prevents default", () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const calls = [];
  let prevented = 0;

  globalThis.window = {
    innerWidth: 1280,
    history: { state: null, pushState() {}, back() {} },
    addEventListener() {},
  };
  globalThis.document = {
    querySelector: () => null,
  };

  try {
    const manager = new BackNavigationManager();
    manager.stack.push({ id: "bottom", onBack: () => calls.push("bottom") });
    manager.stack.push({ id: "top", onBack: () => calls.push("top") });

    manager.handleKeyDown({
      key: "Escape",
      defaultPrevented: false,
      isComposing: false,
      repeat: false,
      preventDefault() {
        prevented += 1;
      },
    });

    assert.deepEqual(calls, ["top"]);
    assert.equal(prevented, 1);
    assert.equal(manager.stack.length, 1);
    assert.equal(manager.stack[0].id, "bottom");

    // Native <dialog open> owns Escape so stacked layers must NOT double-close
    globalThis.document.querySelector = (sel) => (sel === "dialog[open]" ? {} : null);
    manager.handleKeyDown({
      key: "Escape",
      defaultPrevented: false,
      isComposing: false,
      repeat: false,
      preventDefault() {
        prevented += 1;
      },
    });
    assert.deepEqual(calls, ["top"]);
    assert.equal(prevented, 1);
    assert.equal(manager.stack.length, 1);
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
  }
});
