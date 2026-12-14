import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function openInbox(page: import("@playwright/test").Page, history: string[] = [], extraFriends = 0) {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const user = { _id: "000000000000000000000001", username: "Maya Joshi", status: "⚡ Quick replies: Rapid response on weekdays" };
  const friend = { _id: "aaaaaaaaaaaaaaaaaaaaa501", username: "Ava Roy" };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("pulse_custom_server_url", location.origin));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/check", route => route.fulfill({ json: user }));
  const others = Array.from({ length: extraFriends }, (_, i) => ({
    _id: String(i + 1).padStart(24, "b"), username: "Contact " + i,
    lastMessage: { text: "Preview " + i, createdAt: new Date(Date.now() - 3600000).toISOString() },
  }));
  await page.route("**/api/friends", route => route.fulfill({ json: [friend, ...others] }));
  await page.route("**/api/chat/" + friend._id + "?type=user", route => route.fulfill({
    json: [...history, "The lake trail is open again.", "Want to catch the sunrise?", "Yes! Meet at the bridge?"].map((text, i) => ({
      _id: String(i + 10).padStart(24, "f"), text, createdAt: new Date().toISOString(),
      senderId: i % 2 ? user._id : friend._id, receiverId: i % 2 ? friend._id : user._id,
    })),
  }));
  await page.goto("/");
  const contact = page.getByText(friend.username, { exact: true }).first();
  await expect(contact).toBeVisible();
  return { user, friend, contact, errors };
}

test("a draft update in a large inbox leaves unrelated rows alone", async ({ page, isMobile }) => {
  test.skip(isMobile);
  await page.addInitScript(() => {
    localStorage.setItem("pulse-locked-chats", JSON.stringify(["1".padStart(24, "b")]));
    const get = Storage.prototype.getItem;
    let reads = 0;
    Storage.prototype.getItem = function(key) {
      if (key === "pulse-locked-chats") reads++;
      return get.call(this, key);
    };
    Object.defineProperty(window, "lockReads", { get: () => reads });
  });
  const { contact } = await openInbox(page, [], 64);
  const rows = page.locator(".inbox-row");
  await expect(rows).toHaveCount(66);
  await expect(rows.filter({ hasText: "Contact 0" })).toContainText("Locked chat");
  await contact.click();
  await expect(page.locator("[data-thread-scroll]")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.hover();
  await field.focus();
  const hiddenBlurs = await rows.locator('button[title="Chat options"]').evaluateAll(buttons =>
    buttons.filter(button => getComputedStyle(button).backdropFilter !== "none").length);
  expect(hiddenBlurs).toBe(0);
  const before = await page.evaluate(() => Reflect.get(window, "lockReads"));
  await field.fill("Weekend plans");
  await expect.poll(() => page.evaluate(() =>
    localStorage.getItem("pulse-chat-drafts:000000000000000000000001"))).toContain("Weekend plans");
  expect(await page.evaluate(() => Reflect.get(window, "lockReads")) - before).toBeLessThan(5);
  await rows.filter({ hasText: "Contact 1" }).first().click();
  await expect(rows.filter({ hasText: "Ava Roy" })).toContainText("Weekend plans");
  await expect(rows.filter({ hasText: "Contact 0" })).not.toContainText("Preview 0");
});

test("vertical and cancelled gestures leave reply closed, a right swipe opens it", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact } = await openInbox(page);
  await contact.click();
  const message = page.locator("[data-thread-scroll]").getByText("Yes! Meet at the bridge?");
  await expect(message).toBeVisible();
  const gesture = async (x: number, y: number, end: string) => {
    for (const type of ["touchstart", "touchmove", end]) {
      const touch = { identifier: 1, clientX: type === "touchstart" ? 10 : x, clientY: type === "touchstart" ? 150 : y };
      await message.dispatchEvent(type, { touches: type === end ? [] : [touch], changedTouches: [touch] });
    }
  };
  const reply = page.getByText(/^Replying to /);
  await gesture(20, 250, "touchend");
  await expect(reply).toHaveCount(0);
  await gesture(100, 150, "touchcancel");
  await expect(reply).toHaveCount(0);
  await gesture(100, 150, "touchend");
  await expect(reply).toBeVisible();
});

test("rail labels follow hover and keyboard focus without clipping profile status", async ({ page, isMobile }) => {
  test.skip(isMobile);
  const { user } = await openInbox(page);
  const rail = page.getByRole("navigation", { name: "Activity Rail" });
  const tip = page.getByRole("tooltip");
  for (const name of ["Pulse Home", "Chats", "Status updates", "Groups", "Calls", "Settings", "My Profile"]) {
    const button = rail.getByRole("button", { name, exact: true });
    await button.hover();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(name === "My Profile" ? user.username : name);
    expect(await tip.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
    if (name === "My Profile") await expect(tip).toContainText(user.status);
  }
  if (process.env.PULSE_UI_SHOTS) await page.screenshot({ path: "node_modules/rail-profile.png", clip: { x: 0, y: 525, width: 420, height: 195 } });
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
  await page.mouse.move(400, 400);
  await rail.getByRole("button", { name: "Groups" }).focus();
  await page.keyboard.press("Tab");
  await expect(tip).toHaveText("Calls");
});

test("portrait caller photo remains centered and circular inside the call rings", async ({ page }) => {
  await openInbox(page);
  await page.evaluate(async () => {
    const { useCallStore } = await import("/src/store/useCallStore.js");
    const photo = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="520"><rect width="300" height="520" fill="teal"/></svg>';
    useCallStore.setState({ callState: "connected", callType: "audio", callDuration: 7,
      peerUser: { name: "Ava Roy", profilePic: "data:image/svg+xml," + encodeURIComponent(photo) } });
  });
  const avatar = page.locator(".pc-orbit img.pc-avatar");
  await expect(avatar).toBeVisible();
  await avatar.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    await Promise.allSettled(img.parentElement!.getAnimations().map(a => a.finished));
  });
  const orbit = (await page.locator(".pc-orbit").boundingBox())!;
  const image = (await avatar.boundingBox())!;
  expect(image.height).toBeCloseTo(image.width, 0);
  expect(image.y + image.height / 2).toBeCloseTo(orbit.y + orbit.height / 2, 0);
  expect(image.x + image.width / 2).toBeCloseTo(orbit.x + orbit.width / 2, 0);
  expect(image.width).toBeCloseTo(orbit.width - 5, 0);
  await expect(avatar).toHaveCSS("object-fit", "cover");
});

test("code messages keep the first character visible and wrap within the bubble", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 700 });
  const short = 'print("Hello")';
  const long = '    print("' + "abcdef".repeat(20) + '")';
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      async writeText(text: string) { sessionStorage.setItem("copiedSnippet", text); },
    } });
  });
  const { contact } = await openInbox(page, [
    "Example:",
    "```python\n" + short + "\n```",
    "```python\n" + long + "\n```",
  ]);
  await contact.click();
  const blocks = page.locator("[data-thread-scroll] div[data-code-block]");
  await expect(blocks).toHaveCount(2);
  const first = blocks.first();
  await expect(first.locator("code")).toHaveText(short);
  await first.scrollIntoViewIfNeeded();
  const outgoing = page.locator('[data-bubble="out"]').filter({ has: page.locator("pre") });
  await expect(outgoing).toContainText(short);
  if (process.env.PULSE_UI_SHOTS) await outgoing.screenshot({
    path: test.info().outputPath("python-message.png"), animations: "disabled", scale: "css",
  });
  for (const block of await blocks.all()) {
    const inset = await block.locator("pre").evaluate(pre => {
      const code = pre.querySelector("code")!.getBoundingClientRect();
      const box = pre.getBoundingClientRect();
      return Math.min(code.left - box.left, box.bottom - code.bottom);
    });
    expect(inset).toBeGreaterThanOrEqual(10);
    await expect(block.getByRole("button", { name: "Copy", exact: true })).toBeVisible();
  }
  await first.getByRole("button", { name: "Copy", exact: true }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("copiedSnippet"))).toBe(short);
  const second = blocks.last();
  const pre = second.locator("pre");
  expect(await pre.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await second.getByRole("button", { name: "Wrap", exact: true }).click();
  await expect.poll(() => pre.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await pre.textContent()).toBe(long);
  expect(await second.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("navigation, interruptions and reduced motion", async ({ page, isMobile }) => {
  const { contact, errors } = await openInbox(page);
  const pager = page.locator("[data-inbox-pages]");
  const lens = page.locator(".tab-lens");
  const tab = (name: string) => page.locator(isMobile ? '[data-mobile-nav="' + name + '"]' : '[data-rail-tab="' + name + '"]');
  const slide = () => pager.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41 / el.clientWidth);
  if (isMobile) {
    await expect(lens).toBeVisible();
    const gesture = async (type: string, clientX: number) => {
      await page.locator(".inbox-pager").dispatchEvent(type, {
        touches: type === "touchcancel" ? [] : [{ identifier: 1, clientX, clientY: 310 }],
        changedTouches: [{ identifier: 1, clientX, clientY: 310 }],
      });
    };
    await gesture("touchstart", 300);
    await gesture("touchmove", 180);
    const progress = await slide();
    expect(progress).toBeLessThan(-.2);
    const lensPosition = await lens.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).m41 / el.getBoundingClientRect().width);
    expect(lensPosition).toBeCloseTo(-progress, 2);
    await gesture("touchcancel", 180);
    await expect.poll(slide).toBeCloseTo(0);
  }
  await tab("updates").click();
  await expect.poll(slide).toBeCloseTo(-1);
  await tab("groups").click();
  await expect.poll(slide).toBeCloseTo(-2);
  await tab("chats").click();
  await expect.poll(slide).toBeCloseTo(0);
  await page.getByTitle("More options", { exact: true }).click();
  await page.locator(".inbox-menu-content").getByText("Settings").click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator("[data-panel=Settings]")).toHaveCount(0);
  await contact.click();
  await expect(page.locator("[data-thread-scroll]").getByText("Yes! Meet at the bridge?")).toBeVisible();
  if (!isMobile) {
    await page.getByTitle("Scratchpad & Notes", { exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Quick Notes" })).toBeVisible();
    await page.getByTitle("Close Drawer").click();
  }
  const attach = page.locator("#attach-button");
  const tray = page.locator("#attach-menu-popover");
  await attach.click();
  await expect(tray).toBeVisible();
  await attach.evaluate((button: HTMLButtonElement) => {
    button.click();
    return new Promise<void>(resolve => requestAnimationFrame(() => { button.click(); resolve(); }));
  });
  await expect(tray).toBeVisible();
  await expect(tray).not.toHaveAttribute("inert");
  await expect.poll(() => tray.evaluate(el => getComputedStyle(el).opacity)).toBe("1");
  await page.getByLabel("Close attachments").click();
  await expect(tray).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await attach.click();
  await expect(tray).toBeVisible();
  expect(await tray.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await attach.click();
  await expect(tray).toHaveCount(0);
  await page.locator(".composer-shell textarea").fill("See you there!");
  await expect(page.locator(".animate-composer-echo, .typing-fx > *")).toHaveCount(0);
  expect(errors).toEqual([]);
});


test("typing and keyboard frames avoid redundant layout and scrolling", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 64 }, (_, i) => "History " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.focus();
  await field.evaluate(el => {
    const getHeight = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!.get!;
    let reads = 0;
    Object.defineProperty(el, "scrollHeight", { get() { reads++; return getHeight.call(this); } });
    Object.defineProperty(el, "heightReads", { get: () => reads });
  });
  await field.pressSequentially("Smooth typing");
  await expect(field).toHaveValue("Smooth typing");
  expect.soft(await field.evaluate(el => Reflect.get(el, "heightReads"))).toBe(0);
  const writes = await thread.evaluate(async el => {
    let writes = 0;
    const scroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop")!;
    Object.defineProperty(el, "scrollTop", {
      get: scroll.get,
      set(value) { writes++; scroll.set!.call(this, value); },
    });
    for (let i = 1; i <= 12; ++i) {
      window.dispatchEvent(new CustomEvent("pulse:ime", {
        detail: { open: true, height: i * 20, animating: i !== 12 },
      }));
      await new Promise(requestAnimationFrame);
    }
    return writes;
  });
  expect.soft(writes).toBe(0);
  const viewport = page.viewportSize()!;
  const bottomGap = () => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  await page.setViewportSize({ ...viewport, height: viewport.height - 240 });
  await expect.poll(bottomGap).toBeLessThanOrEqual(2);
  await expect(field).toBeFocused();
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  await page.setViewportSize(viewport);
  await expect.poll(() => thread.evaluate(el => el.scrollTop)).toBe(0);
  const firstRow = thread.locator('[id^="msg-"]').first();
  const readingId = await firstRow.getAttribute("id");
  await page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const rows = useChatStore.getState().messages;
    useChatStore.setState({ messages: [...rows, {
      ...rows.at(-1), _id: "aaaaaaaaaaaaaaaaaaaaa701", text: "New arrival",
      createdAt: new Date().toISOString(),
    }] });
  });
  await expect(thread.getByText("New arrival")).toBeAttached();
  await expect(firstRow).toHaveAttribute("id", readingId!);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  expect(errors).toEqual([]);
});

test("composer grows and shrinks, and keeps one bubble through send confirmation", async ({ page }) => {
  const history = Array.from({ length: 64 }, (_, i) => "Earlier message " + i);
  const { contact, errors, friend, user } = await openInbox(page, history);
  await contact.click();
  await expect(page.locator("[data-thread-scroll]").getByText("Yes! Meet at the bridge?")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const primary = page.locator(".composer-primary");
  const send = page.getByRole("button", { name: "Send message", exact: true });
  const record = page.getByRole("button", { name: "Record Audio Note" });
  await expect(record).toBeVisible();
  const inputHeight = () => field.evaluate(el => el.clientHeight);
  // Wait for the chat route to finish sliding before measuring its controls.
  await primary.evaluate(async el => {
    const route = el.closest("main");
    await Promise.allSettled((route?.getAnimations() ?? []).map(animation => animation.finished));
  });
  const initial = await primary.boundingBox();
  await field.fill("First line\n");
  await expect.poll(inputHeight).toBe(60);
  await field.fill("First line\nNext line\nLast line");
  await expect.poll(inputHeight).toBe(82);
  await expect(record).toHaveCount(0);
  await expect(send).toBeVisible();
  await field.fill("Long draft. ".repeat(80));
  await expect.poll(inputHeight).toBe(136);
  await field.fill("Meet at six");
  await expect.poll(inputHeight).toBe(38);
  await field.evaluate(async el => {
    await Promise.allSettled(el.parentElement!.getAnimations().map(animation => animation.finished));
  });
  const ready = await primary.boundingBox();
  expect(ready!.x).toBeCloseTo(initial!.x, 0);
  expect(ready!.y).toBeCloseTo(initial!.y, 0);
  const id = "bbbbbbbbbbbbbbbbbbbbbb01";
  let acknowledge!: () => void;
  const pending = new Promise<void>(resolve => { acknowledge = resolve; });
  await page.route("**/api/chat/send/" + friend._id, async route => {
    await pending;
    await route.fulfill({ json: {
      ...route.request().postDataJSON(), _id: id, senderId: user._id, receiverId: friend._id,
      createdAt: new Date().toISOString(),
    } });
  });
  await send.click();
  const bubble = page.locator("[data-thread-scroll] [data-bubble=out]").last();
  await expect(bubble).toContainText("Meet at six");
  await expect(bubble).toHaveCSS("animation-name", "bubbleGlide");
  const optimistic = await bubble.elementHandle();
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect.poll(() => page.locator("[data-thread-scroll]").evaluate(el =>
    el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  await field.pressSequentially("Next draft");
  acknowledge();
  await expect(page.locator("#msg-" + id)).toBeVisible();
  expect(await optimistic!.evaluate(el => el.isConnected)).toBe(true);
  await expect(field).toHaveValue("Next draft");
  await field.clear();
  await expect(record).toBeVisible();
  await expect(field).toHaveValue("");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await field.fill("One\nTwo");
  await expect.poll(inputHeight).toBe(60);
  expect(await primary.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await field.clear();
  await expect.poll(inputHeight).toBe(38);
  const thread = page.locator("[data-thread-scroll]");
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  await field.fill("One\nTwo\nThree");
  await expect.poll(inputHeight).toBe(82);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  expect(errors).toEqual([]);
});
