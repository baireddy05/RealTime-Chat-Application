import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function openInbox(page: import("@playwright/test").Page, history: string[] = [], extraFriends = 0, extraRooms = 0) {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const user = { _id: "000000000000000000000001", username: "Maya Joshi", status: "⚡ Quick replies: Rapid response on weekdays" };
  const friend = { _id: "aaaaaaaaaaaaaaaaaaaaa501", username: "Ava Roy", ...(extraFriends ? { lastMessage: { text: "Recent", createdAt: new Date().toISOString() } } : {}) };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("pulse_custom_server_url", location.origin));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/check", route => route.fulfill({ json: user }));
  const previewAt = new Date(Date.now() - 3600000).toISOString();
  const others = Array.from({ length: extraFriends }, (_, i) => ({
    _id: String(i + 1).padStart(24, "b"), username: "Contact " + i,
    lastMessage: { text: "Preview " + i, createdAt: previewAt },
  }));
  if (extraRooms) await page.route("**/api/chat/rooms", route => route.fulfill({
    json: Array.from({ length: extraRooms }, (_, i) => ({
      _id: String(i + 1).padStart(24, "c"), name: "Group " + i, members: [],
      lastMessage: { text: "Hello", createdAt: new Date(Date.now() - 7200000 - i * 1000).toISOString() },
    })),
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

test("chat menus and prompts share glass, with safe dismissal and an optional report reason", async ({ page, isMobile }, info) => {
  const { contact, errors } = await openInbox(page);
  const submissions: string[] = [];
  await page.route("**/api/friends/{block,report}/**", route => {
    submissions.push(route.request().postData() || "");
    return route.fulfill({ json: {} });
  });
  const menu = page.locator(".inbox-context-menu");
  const prompt = page.locator("dialog.pulse-prompt");
  await contact.click({ button: "right" });
  await expect(menu).toHaveCSS("background-image", /radial-gradient/);
  await menu.getByText("Block Ava Roy").click();
  await expect(prompt).toHaveCSS("background-image", /radial-gradient/);
  await expect(prompt.getByText("Cancel")).toBeFocused();
  if (process.env.PULSE_UI_SHOTS) await page.screenshot({path: "node_modules/pulse-confirm-" + info.project.name + ".png", scale:"css", animations:"disabled"});
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveCount(0);
  await expect(menu).toBeVisible();
  await menu.getByText("Report spam").click();
  await prompt.getByRole("textbox").fill("do not send");
  if (isMobile) await page.goBack();
  else await prompt.getByText("Cancel").click();
  await expect(prompt).toHaveCount(0);
  expect(submissions).toEqual([]);
  await menu.getByText("Report spam").click();
  await expect(prompt.getByRole("textbox")).toHaveValue("");
  await prompt.getByRole("textbox").fill("Spam");
  await prompt.getByRole("button", { name: "Report" }).click();
  await expect.poll(() => submissions).toEqual([JSON.stringify({ reason: "Spam" })]);
  expect(errors).toEqual([]);
});

test("glass survives panel, attachment, and chat menu overrides", async ({ page, isMobile }, info) => {
  const { contact, errors } = await openInbox(page);
  test.setTimeout(150000);
  const check = async (selector: string, name: string) => {
    const panel = page.locator(selector);
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("background-image", /radial-gradient/);
    await expect(panel).toHaveCSS("box-shadow", /inset/);
    if (process.env.PULSE_UI_SHOTS) await page.screenshot({path:"node_modules/pulse-" + name + "-" + info.project.name + ".png", scale:"css", animations:"disabled"});
  };
  await page.getByTitle("More options", {exact:true}).click();
  await page.locator(".inbox-menu-content").getByText("Settings").click();
  await check("[data-panel=Settings]", "settings");
  // A live filter over the full viewport repaints the inbox on each frame.
  // Keep the reflected glass and translucent tint on the panel itself.
  await expect(page.locator(".panel-overlay:has([data-panel=Settings])")).toHaveCSS("backdrop-filter", "none");
  await expect(page.locator("[data-panel=Settings]")).toHaveCSS("background-color", /(?:rgba\(.*,[ ]*|color\(srgb .* \/ )0\.[0-9]+\)/);
  await page.locator("[data-panel=Settings]").getByRole("button", { name: /Arctic Daylight/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await check("[data-panel=Settings]", "light-settings");
  await page.getByRole("button", {name:"Done", exact:true}).click();
  await contact.click();
  await page.locator('input[type="file"][accept="image/*"]').first().setInputFiles({
    name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("not a photo"),
  });
  await expect(page.locator(".pulse-prompt")).toContainText("Please select an image file");
  await page.getByRole("button", {name:"OK", exact:true}).click();
  await page.locator("[data-bubble]").last().click({button:"right"});
  await check("dialog.message-sheet section", "message-menu");
  await page.locator("dialog.message-sheet").getByLabel("Close", {exact:true}).click();
  await page.locator("#attach-button").click();
  await check("#attach-menu-popover", "attachments");
  await page.locator("#attach-menu-popover .attach-heading button").click();
  await page.getByTitle("Thread details").click();
  await check("[data-chat-menu]", "thread-menu");
  if (isMobile) await page.goBack();
  expect(errors).toEqual([]);
});

test("mobile inbox keeps a bounded list and restores its position and drafts on Back", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact, errors } = await openInbox(page, [], 160);
  const inbox = page.locator(".inbox-window");
  const rows = inbox.locator(".inbox-row");
  await expect(inbox).toBeVisible();
  expect(await rows.count()).toBeLessThan(32);
  await contact.tap();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("Back in a minute");
  await page.getByTitle("Back to conversations").tap();
  await expect(rows.filter({ hasText: "Ava Roy" })).toContainText("Back in a minute");
  await inbox.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const tail = inbox.getByText("Contact 159", { exact: true });
  await expect(tail).toBeInViewport();
  await tail.tap();
  await expect(field).toHaveValue("");
  await page.getByTitle("Back to conversations").tap();
  await expect(tail).toBeInViewport();
  await inbox.evaluate(el => { el.scrollTop = 0; });
  await contact.tap();
  await expect(field).toHaveValue("Back in a minute");
  expect(errors).toEqual([]);
});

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


test("long chats open with a bounded window and keep the reading position when expanding", async ({ page, isMobile }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 90 }, (_, i) => "Older " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  const rows = thread.locator('[id^="msg-"]');
  const initial = await rows.count();
  expect(initial).toBeLessThanOrEqual(isMobile ? 20 : 36);
  if (isMobile) await expect(thread.locator("[data-quick-actions]")).toHaveCount(0);
  await thread.evaluate(el => {
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: -180, bubbles: true }));
    el.scrollTop = 50;
  });
  const anchor = thread.getByText("Older " + (93 - initial), { exact: true });
  const position = () => anchor.evaluate(el => el.getBoundingClientRect().top);
  const before = await position();
  await expect.poll(() => rows.count()).toBeGreaterThan(initial);
  await expect.poll(async () => Math.abs((await position()) - before)).toBeLessThan(2);
  await thread.getByRole("button", { name: /Show earlier messages/ }).click();
  await expect(thread.getByText("Older 15", { exact: true })).toBeAttached();
  expect(errors).toEqual([]);
});

test("a pin outside the opening window jumps to the original message", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 78 }, (_, i) => "Item " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  const original = thread.getByText("Item 7", { exact: true });
  await expect(original).toHaveCount(0);
  await page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const rows = useChatStore.getState().messages;
    useChatStore.setState({ messages: rows.map((row, i) => i === 7 ? { ...row, isPinned: true } : row) });
  });
  await page.getByText("PINNED", { exact: true }).click();
  await expect(original).toBeInViewport();
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  expect(errors).toEqual([]);
});

test("keyboard overlay, scroll and layout resize preserve a single anchored chat", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact, errors } = await openInbox(page, Array.from({ length: 40 }, (_, i) => "Line " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  await field.tap();
  const viewport = page.viewportSize()!;
  const height = () => page.locator("[data-chat-pane]").evaluate(el => el.clientHeight);
  const gap = () => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  const before = await height();
  const cover = (pixels: number) => page.evaluate(px => {
    const vv = window.visualViewport!;
    Object.defineProperty(vv, "height", { configurable: true, value: window.innerHeight - px });
    vv.dispatchEvent(new Event("resize"));
  }, pixels);
  await cover(268);
  await expect.poll(height).toBe(before - 268);
  await expect.poll(gap).toBeLessThanOrEqual(2);
  const art = page.locator("[data-chat-pane] > .pulse-backdrop");
  await expect.poll(() => art.evaluate(el => el.clientHeight)).toBe(before);
  await thread.dispatchEvent("touchstart", { touches: [{ identifier: 1, clientX: 90, clientY: 220 }] });
  await thread.dispatchEvent("touchmove", { touches: [{ identifier: 1, clientX: 90, clientY: 320 }] });
  await thread.dispatchEvent("touchend", { touches: [] });
  await expect(field).toBeFocused();
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, "height");
  });
  await page.setViewportSize({ ...viewport, height: viewport.height - 268 });
  await expect.poll(height).toBe(before - 268);
  await expect.poll(gap).toBeLessThanOrEqual(2);
  await page.setViewportSize(viewport);
  await expect.poll(height).toBe(before);
  await expect.poll(gap).toBeLessThanOrEqual(2);
  expect(errors).toEqual([]);
});

test("rapid sends keep keyboard focus, order and encryption even with delayed receipts", async ({ page, isMobile }) => {
  const { contact, errors, friend, user } = await openInbox(page);
  await contact.click();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const button = page.getByRole("button", { name: "Send message", exact: true });
  const pressSend = () => isMobile ? button.tap() : button.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  const requests: import("@playwright/test").Route[] = [];
  await page.route("**/api/chat/send/" + friend._id, route => { requests.push(route); });
  const confirm = async (index: number) => {
    await expect.poll(() => requests.length).toBe(index + 1);
    const route = requests[index];
    const body = route.request().postDataJSON();
    expect(body.isEncrypted).toBe(true);
    expect(body.text).toMatch(/^\[e2ee\]:/);
    await route.fulfill({ json: { ...body, _id: String(100 + index).padStart(24, "b"),
      senderId: user._id, receiverId: friend._id, createdAt: new Date(Date.now() + 1000 + index).toISOString() } });
  };
  const chime = page.waitForResponse(response => new URL(response.url()).pathname === "/pulse-send.wav");
  await field.fill("First outgoing");
  await field.evaluate(el => {
    el.addEventListener("blur", () => el.setAttribute("data-lost-focus", "true"));
  });
  await pressSend();
  await expect(field).toBeFocused();
  await field.fill("Second outgoing");
  await pressSend();
  await expect(field).toBeFocused();
  await expect(field).not.toHaveAttribute("data-lost-focus", "true");
  await expect(thread.getByText("Second outgoing", { exact: true })).toBeVisible();
  expect(requests.length).toBe(1);
  expect((await chime).ok()).toBe(true);
  await confirm(0);
  await expect.poll(() => requests.length).toBe(2);
  await expect(thread.locator("[data-bubble=out]").last()).toContainText("Second outgoing");
  await confirm(1);
  await expect(thread.getByText("First outgoing", { exact: true })).toHaveCount(1);
  await field.fill("After dismissal");
  await field.blur();
  await pressSend();
  await expect(field).not.toBeFocused();
  await expect.poll(() => requests.length).toBe(3);
  await requests[2].fulfill({ status: 503, json: { message: "Offline" } });
  await expect(field).toHaveValue("After dismissal");
  await expect(field).not.toBeFocused();
  await field.focus();
  await pressSend();
  await expect.poll(() => requests.length).toBe(4);
  await field.fill("My next draft");
  await requests[3].fulfill({ status: 503, json: { message: "Offline" } });
  const recover = page.getByRole("button", { name: "Add to draft" });
  await expect(recover).toBeVisible();
  await expect(field).toHaveValue("My next draft");
  await expect(field).toBeFocused();
  await recover.click();
  await expect(field).toHaveValue("My next draft\nAfter dismissal");
  await expect(recover).toHaveCount(0);
  await expect(field).toBeFocused();
  expect(errors).toEqual([]);
});

test("typing status and IME composition leave the transcript in place", async ({ page }) => {
  const { contact, friend, errors } = await openInbox(page, Array.from({ length: 32 }, (_, i) => "History " + i));
  await contact.click();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  const thread = page.locator("[data-thread-scroll]");
  const latest = thread.getByText("Yes! Meet at the bridge?");
  await expect(latest).toBeVisible();
  await field.fill("Still composing");
  await page.locator("main").evaluate(el => Promise.allSettled(el.getAnimations().map(a => a.finished)));
  const position = () => latest.evaluate(el => el.getBoundingClientRect().bottom);
  const initial = await position();
  await page.evaluate(async id => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    useChatStore.setState({ typingUsers: { [id]: ["Ava"] } });
  }, friend._id);
  await expect(page.locator(".thread-head").getByText("typing", { exact: true })).toBeVisible();
  expect(await position()).toBeCloseTo(initial, 0);
  let sends = 0;
  await page.route("**/api/chat/send/*", route => { sends++; return route.abort(); });
  await field.dispatchEvent("compositionstart");
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await field.dispatchEvent("compositionend");
  await field.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await expect(field).toHaveValue("Still composing");
  await expect(field).toBeFocused();
  expect(sends).toBe(0);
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

test("shared motion moves controls without tweening layout or blur", async ({ page }) => {
  const { contact } = await openInbox(page);
  await page.evaluate(() => {
    const expensive = new Set<string>();
    window.addEventListener("transitionrun", e => {
      if (/^(?:width|height|max-width|max-height|box-shadow|left|top|backdrop-filter)$/.test(e.propertyName)) {
        expensive.add(e.propertyName);
      }
    });
    Reflect.set(window, "expensiveTransitions", expensive);
  });
  const filters = page.locator(".inbox-filters");
  await filters.getByText("Unread", { exact: true }).click();
  await filters.getByText("All", { exact: true }).click();
  await contact.click();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("First line\nSecond line\nThird line");
  await expect(field).toHaveCSS("height", "82px");
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeVisible();
  await expect.poll(() => field.evaluate(el => {
    const tools = el.closest(".composer-shell")!.querySelectorAll(".composer-actions > button:not([inert]), .composer-primary");
    return [...tools].filter(tool => tool.clientWidth).every(tool => tool.getBoundingClientRect().left >= el.getBoundingClientRect().right - 1);
  })).toBeTruthy();
  await field.fill("");
  await expect(field).toHaveCSS("height", "38px");
  expect(await page.evaluate(() => [...Reflect.get(window, "expensiveTransitions")])).toEqual([]);
});

test("story playback holds its place and advances from a single continuous animation", async ({ page, isMobile }) => {
  const { user, errors } = await openInbox(page);
  await page.route("**/api/statuses", route => route.fulfill({ json: ["Morning walk", "Coffee stop"].map((text, i) => ({
    _id: String(i + 1).padStart(24, "d"), userId: user._id, text, createdAt: new Date().toISOString(),
  })) }));
  await page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    await useChatStore.getState().getStatuses();
  });
  await page.locator(isMobile ? '[data-mobile-nav="updates"]' : '[data-rail-tab="updates"]').click();
  await page.getByText("View all", { exact: true }).first().click();
  const progress = page.locator(".story-progress");
  await expect(progress).toBeVisible();
  await progress.dispatchEvent("mousedown");
  const state = () => progress.evaluate(el => el.getAnimations()[0]?.playState);
  await expect.poll(state).toBe("paused");
  await progress.evaluate(el => { el.getAnimations()[0].currentTime = 2500; });
  await expect.poll(() => progress.evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a)).toBeCloseTo(.5);
  await progress.dispatchEvent("mouseup");
  await expect.poll(state).toBe("running");
  await progress.evaluate(el => el.getAnimations()[0].finish());
  await expect(page.locator(".story-stage")).toContainText("Coffee stop");
  expect(errors).toEqual([]);
});

test("voice note animation follows playback, speed, pause and seeking", async ({ page }) => {
  const { contact, errors } = await openInbox(page);
  await contact.click();
  await expect(page.locator("[data-thread-scroll]").getByText("Yes! Meet at the bridge?")).toBeVisible();
  await page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const samples = 8000 * 20;
    const data = new ArrayBuffer(44 + samples);
    const view = new DataView(data);
    const text = (at: number, s: string) => [...s].forEach((c,i) => view.setUint8(at+i,c.charCodeAt(0)));
    text(0, "RIFF"); view.setUint32(4, samples + 36, true); text(8, "WAVEfmt ");
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true);
    view.setUint16(32, 1, true); view.setUint16(34, 8, true);
    text(36, "data"); view.setUint32(40, samples, true);
    new Uint8Array(data, 44).fill(128);
    const audio = URL.createObjectURL(new Blob([data], { type: "audio/wav" }));
    const rows = useChatStore.getState().messages;
    useChatStore.setState({ messages: [{ ...rows[0], text: "", decryptedText: "", audio }] });
  });
  const play = page.getByTitle("Play voice note");
  await play.click();
  const timeline = () => page.locator("[data-bubble] audio").evaluate(el => {
    const clock = el.parentElement!.getAnimations({ subtree: true }).find(a => (a.effect as KeyframeEffect).getKeyframes().some(f => f.clipPath));
    return [clock?.playState, clock?.playbackRate, clock?.currentTime];
  });
  await expect.poll(async () => (await timeline())[0]).toBe("running");
  await page.getByTitle("Change playback speed").click();
  await expect.poll(async () => (await timeline())[1]).toBe(1.5);
  await page.getByTitle("Pause", {exact:true}).click();
  await expect.poll(async () => (await timeline())[0]).toBeFalsy();
  await page.locator("[data-bubble] audio").evaluate((el: HTMLAudioElement) => { el.currentTime = 10; });
  await expect(page.locator("[data-bubble] [aria-hidden=true][style*=clip-path]")).toHaveCSS("clip-path", /50%/);
  expect(errors).toEqual([]);
});

test("desktop chat switches keep a large inbox bounded and its last contact reachable", async ({ page, isMobile }) => {
  test.skip(isMobile);
  const { contact, errors } = await openInbox(page, ["Hello again"], 180);
  await contact.click();
  const field = page.getByRole("textbox", { name: "Message", exact: true });
  await field.fill("Tea at four");
  const rows = page.locator(".inbox-stream .inbox-row");
  expect(await rows.count()).toBeLessThan(50);
  const inbox = page.locator(".inbox-window");
  await inbox.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await inbox.getByText("Contact 179", { exact: true }).click();
  await expect(field).toHaveValue("");
  await inbox.evaluate(el => { el.scrollTop = 0; });
  await contact.click();
  await expect(field).toHaveValue("Tea at four");
  expect(errors).toEqual([]);
});

test("desktop typing and sending use local feedback without measuring the caret", async ({ page, isMobile }) => {
  test.skip(isMobile);
  const { contact, friend, user } = await openInbox(page);
  await page.route("**/api/chat/send/" + friend._id, route => route.fulfill({ json: {
    ...route.request().postDataJSON(), _id: "outgoing", senderId: user._id, receiverId: friend._id,
    createdAt: new Date().toISOString(),
  } }));
  await contact.click();
  const field = page.locator(".composer-field textarea");
  await field.focus();
  await field.evaluate(el => {
    const measure = el.getBoundingClientRect.bind(el);
    let reads = 0;
    el.getBoundingClientRect = () => { reads++; return measure(); };
    Object.defineProperty(el, "caretReads", { get: () => reads });
  });
  await field.pressSequentially("A longer draft", { delay: 26 });
  expect.soft(await field.evaluate(el => Reflect.get(el, "caretReads"))).toBe(0);
  await field.press("Enter");
  await expect(page.locator("#msg-outgoing")).toContainText("A longer draft");
  expect(await page.locator(".typing-fx > *").count()).toBe(0);
  await expect(field).toBeFocused();
});

test("web scroll keeps glass controls free of live backdrop sampling over messages", async ({ page }) => {
  const { contact } = await openInbox(page, Array.from({ length: 48 }, (_, i) => "Line " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  const filters = await page.locator('.composer-shell, .thread-person, [title="Scroll to bottom"]').evaluateAll(nodes =>
    nodes.map(el => getComputedStyle(el).backdropFilter).filter(filter => filter && filter !== "none"));
  expect(filters).toEqual([]);
});

test("keyboard reversals follow the viewport without sliding the transcript twice", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact } = await openInbox(page, Array.from({ length: 60 }, (_, i) => "Line " + i));
  await contact.tap();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  await page.locator(".composer-field textarea").focus();
  const frames = await thread.evaluate(async el => {
    const vv = window.visualViewport!;
    const samples = [];
    const frame = () => new Promise(requestAnimationFrame);
    for (const cover of [250, 278, 240, 90, 0]) {
      Object.defineProperty(vv, "height", { configurable: true, value: innerHeight - cover });
      vv.dispatchEvent(new Event("resize"));
      await frame();
      await frame();
      samples.push({
        shift: getComputedStyle(el.firstElementChild!).translate,
        bottom: Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop),
        error: Math.abs(document.querySelector("[data-chat-pane]")!.getBoundingClientRect().bottom - vv.height),
      });
    }
    Reflect.deleteProperty(vv, "height");
    return samples;
  });
  expect(frames.filter(frame => frame.bottom > 2 || frame.error > 2 || frame.shift !== "none")).toEqual([]);
});

test("a laptop opens a viewport of messages and leaves the rest available", async ({ page, isMobile }) => {
  test.skip(isMobile);
  await page.setViewportSize({ width: 1366, height: 768 });
  const { contact } = await openInbox(page, Array.from({ length: 96 }, (_, i) => "Laptop " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  const rows = thread.locator('[id^="msg-"]');
  expect(await rows.count()).toBeLessThanOrEqual(22);
  expect(await thread.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await thread.getByRole("button", { name: /Show earlier messages/ }).click();
  await expect(thread.getByText("Laptop 35", { exact: true })).toBeAttached();
});

test("a bottom-pinned send avoids an extra scroll command while changing row height", async ({ page }) => {
  const { contact, friend, user } = await openInbox(page, Array.from({ length: 64 }, (_, i) => "Short " + i));
  await page.route("**/api/chat/send/" + friend._id, route => route.fulfill({ json: {
    ...route.request().postDataJSON(), _id: "outgoing", senderId: user._id, receiverId: friend._id,
    createdAt: new Date().toISOString(),
  } }));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  const field = page.locator(".composer-field textarea");
  await field.fill("This message wraps across several lines. ".repeat(12));
  await thread.evaluate(el => {
    const scroll = el.scrollTo;
    let calls = 0;
    Object.defineProperty(el, "scrollTo", { value: (...args: unknown[]) => {
      calls++;
      Reflect.apply(scroll, el, args);
    } });
    Object.defineProperty(el, "commands", { get: () => calls });
  });
  await field.press("Enter");
  await expect(page.locator("#msg-outgoing")).toBeInViewport();
  await expect.poll(() => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  expect(await thread.evaluate(el => Reflect.get(el, "commands"))).toBe(0);
});

test("timed Android keyboard motion moves the composer and pinned messages without resizing each frame", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact, errors } = await openInbox(page, Array.from({length: 58}, (_, i) => "Android " + i));
  await contact.tap();
  const dock = page.locator(".composer-dock-wrapper");
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  const field = page.locator(".composer-field textarea");
  await field.focus();
  const viewport = page.viewportSize()!;
  const full = viewport.height;
  const reduced = full - 270;
  const height = (height: number) => page.setViewportSize({ ...viewport, height });
  const begin = (from: number, to: number) => page.evaluate(([from, to]) => {
    const ratio = devicePixelRatio;
    window.dispatchEvent(new CustomEvent("pulse:keyboard-motion", {
      detail: { from: Math.round(from * ratio), to: Math.round(to * ratio),
        duration: 1000, started: Date.now(), curve: [0, .5, 1] },
    }));
  }, [from, to]);
  const top = () => dock.evaluate(el => el.getBoundingClientRect().top);
  const normal = await top();
  const header = page.locator(".thread-head");
  const fixed = await header.evaluate(el => el.getBoundingClientRect().top);
  await begin(full, reduced);
  await expect.poll(top, { timeout: 2500 }).toBeLessThan(normal - 50);
  expect(await thread.evaluate(el => el.firstElementChild!.getAnimations().length)).toBe(1);
  expect(await header.evaluate(el => el.getBoundingClientRect().top)).toBe(fixed);
  await height(reduced);
  await expect.poll(async () => Math.abs(await top() - (normal - 270))).toBeLessThan(2);
  await expect.poll(() => dock.evaluate(el => el.getAnimations().length)).toBe(0);
  await begin(reduced, full);
  await height(full);
  expect(await top()).toBeLessThan(normal - 5);
  await expect.poll(async () => Math.abs(await top() - normal)).toBeLessThan(2);
  await expect(field).toBeFocused();
  await expect.poll(() => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);

  // Reading history must not animate it out from under the user. A
  // cancelled transition must release the dock even without a resize.
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  await begin(full, reduced);
  await expect.poll(top).toBeLessThan(normal - 10);
  expect(await thread.evaluate(el => el.firstElementChild!.getAnimations().length)).toBe(0);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("pulse:keyboard-motion", { detail: { cancel: true } })));
  await expect.poll(top).toBe(normal);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await begin(full, reduced);
  expect(await dock.evaluate(el => el.getAnimations().length)).toBe(0);
  expect(errors).toEqual([]);
});

test("large groups stay windowed and search reuses the inbox scroller", async ({ page, isMobile }) => {
  const { errors } = await openInbox(page, [], 180, 180);
  const groupRows = page.locator(".group-page .inbox-row");
  await expect(groupRows.first()).toBeAttached();
  expect(await groupRows.count()).toBeLessThan(40);
  const inbox = page.locator(".inbox-stream.inbox-window");
  const original = await inbox.elementHandle();
  await inbox.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(inbox.getByText("Group 179", { exact: true })).toBeInViewport();
  const search = page.getByLabel("Search conversations and contacts");
  await search.fill("Contact");
  await expect(inbox.getByText("Contact 0", { exact: true })).toBeInViewport();
  expect(await original!.evaluate(el => el.isConnected)).toBe(true);
  await search.fill("Contact 179");
  await expect(inbox.getByText("Contact 179", { exact: true })).toBeInViewport();
  expect(await original!.evaluate(el => el.isConnected)).toBe(true);
  await expect(groupRows.first()).toBeAttached();
  await search.fill("");
  await page.locator(isMobile ? '[data-mobile-nav="groups"]' : '[data-rail-tab="groups"]').click();
  await expect(page.locator(".group-actions")).toBeInViewport();
  await page.locator(".group-page").evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".group-page").getByText("Group 179", { exact: true })).toBeInViewport();
  expect(errors).toEqual([]);
});

test("scroll gestures keep list text stable and release pressed controls on interruption", async ({ page }) => {
  const { contact } = await openInbox(page);
  const row = contact.locator("xpath=ancestor::*[contains(@class, 'inbox-row')][1]");
  await expect(row).toHaveCSS("animation-name", "none");
  const press = { pointerType: "touch", pointerId: 1, isPrimary: true };
  await row.dispatchEvent("pointerdown", press);
  await expect(row).toHaveCSS("scale", "none");
  await row.dispatchEvent("pointercancel", press);
  const menu = page.getByTitle("More options", { exact: true });
  await menu.dispatchEvent("pointerdown", press);
  await expect(menu).toHaveClass(/is-touch-pressing/);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(menu).not.toHaveClass(/is-touch-pressing/);
});

test("Settings loads native color pickers only when approaching the palette", async ({ page }) => {
  await page.clock.install();
  await openInbox(page);
  await page.getByTitle("More options", { exact: true }).click();
  await page.locator(".inbox-menu-content").getByText("Settings").click();
  const panel = page.locator("[data-panel=Settings]");
  await expect(panel).toBeVisible();
  await page.clock.fastForward(1000);
  const colors = panel.locator('input[type="color"]');
  await expect(colors).toHaveCount(0);
  await panel.getByText("Custom Colors", { exact: true }).scrollIntoViewIfNeeded();
  await expect(colors.first()).toBeAttached();
  await panel.locator(".settings-footer button").click();
  await expect(panel).toHaveCount(0);
});

test("an interrupted tab slide resumes from the visible position", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await openInbox(page);
  const drag = await page.locator(".inbox-pager").evaluate(async el => {
    const track = el.querySelector("[data-inbox-pages]")!;
    const read = () => new DOMMatrix(getComputedStyle(track).transform).m41;
    const touch = (type: string, clientX: number) => {
      const point = new Touch({ identifier: 1, target: el, clientX, clientY: 300 });
      el.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: [point], changedTouches: [point] }));
    };
    document.querySelector<HTMLButtonElement>('[data-mobile-nav="groups"]')!.click();
    await new Promise(requestAnimationFrame);
    const slide = track.getAnimations()[0];
    slide.pause();
    slide.currentTime = 30;
    const start = read();
    touch("touchstart", 160);
    touch("touchmove", 195);
    const end = read();
    touch("touchcancel", 195);
    return end - start;
  });
  expect(drag).toBeCloseTo(35, 0);
});

test("search accepts edits before rebuilding rows and can clear a pending result", async ({ page }) => {
  const { errors } = await openInbox(page, [], 180);
  const field = page.getByLabel("Search conversations and contacts");
  const before = await field.evaluate((el: HTMLInputElement) => {
    const edit = (text: string) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, text);
      el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    };
    edit("Contact 179");
    return [el.value, Boolean(document.querySelector(".inbox-stream.inbox-window"))];
  });
  expect(before).toEqual(["Contact 179", true]);
  await expect(page.locator(".inbox-stream .inbox-row")).toHaveCount(1);
  await expect(page.locator(".inbox-stream")).toContainText("Contact 179");
  await field.fill("Contact 15");
  await page.getByLabel("Clear search").click();
  await expect(field).toHaveValue("");
  await expect(page.locator(".inbox-stream.inbox-window")).toBeVisible();
  expect(errors).toEqual([]);
});

test("Settings moves one sheet and leaves the inbox menu behind", async ({ page }) => {
  const { errors } = await openInbox(page);
  await page.getByTitle("More options", { exact: true }).click();
  const menu = page.locator("dialog[data-inbox-menu]");
  await menu.getByText("Settings", { exact: true }).evaluate((button: HTMLElement) => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-panel="Settings"]')) {
        Reflect.set(window, "menuOverlap", !!document.querySelector("dialog[data-inbox-menu][open]"));
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    button.click();
  });
  const overlay = page.locator(".panel-overlay:has([data-panel=Settings])");
  await expect(overlay).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "menuOverlap"))).toBe(false);
  await expect(overlay).toHaveCSS("animation-name", "none");
  const exit = await overlay.evaluate(async el => {
    el.querySelector<HTMLButtonElement>(".settings-footer button")!.click();
    await Promise.resolve();
    const sheet = el.querySelector(".settings-layout")!;
    return [el, sheet].map(node => node.getAnimations().some(a =>
      !(a instanceof CSSAnimation) && !(a instanceof CSSTransition)));
  });
  expect(exit).toEqual([false, true]);
  await expect(overlay).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Appearance doesn't check push configuration until Sound is opened", async ({ page }) => {
  await openInbox(page);
  await page.clock.install();
  let requests = 0;
  await page.route("**/api/push/config", route => {
    requests++;
    return route.fulfill({ json: {} });
  });
  await page.getByTitle("More options", { exact: true }).click();
  await page.locator(".inbox-menu-content").getByText("Settings").click();
  await expect(page.locator("[data-panel=Settings]")).toBeVisible();
  await page.clock.fastForward(1000);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(requests).toBe(0);
  await page.locator('[data-settings-tab="sound"]').click();
  await expect.poll(() => requests).toBe(1);
});

test("Settings suspends decorative motion and releases it on dismissal", async ({ page, isMobile }) => {
  const { errors } = await openInbox(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-ambient", ""));
  const wave = page.locator(".inbox .pulse-band").first();
  const playState = () => wave.evaluate(el => getComputedStyle(el, "::before").animationPlayState);
  await expect.poll(playState).toBe("running");
  if (isMobile) {
    await page.getByTitle("More options", { exact: true }).click();
    await page.locator(".inbox-menu-content").getByText("Settings").click();
  } else {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
  }
  const panel = page.locator("[data-panel=Settings]");
  await expect(panel).toBeVisible();
  await expect.poll(playState).toBe("paused");
  const running = await page.evaluate(() => document.getAnimations().filter(a =>
    a instanceof CSSAnimation && /^pulse-(bloom|cross|spread)$/.test(a.animationName) &&
    a.playState === "running"
  ).length);
  expect(running).toBe(0);
  const blurs = await page.locator(".web-launchers, .inbox-head input, .inbox-nav").evaluateAll(nodes =>
    nodes.filter(el => el.clientWidth && getComputedStyle(el).backdropFilter !== "none").length);
  expect(blurs).toBe(0);
  if (isMobile) await page.goBack();
  else await panel.getByTitle("Close", { exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(playState).toBe("running");
  expect(errors).toEqual([]);
});
