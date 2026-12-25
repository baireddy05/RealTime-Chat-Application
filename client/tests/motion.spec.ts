import { test, expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import path from "node:path";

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

test("both three-dot menus fade out without flashing on the last frame or an interrupted entry", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 50 }, (_, i) => "Recent " + i));
  for (const inbox of [true, false]) {
    if (!inbox) {
      await contact.click();
      await expect(page.locator("[data-thread-scroll]")).toBeVisible();
    }
    const trigger = page.getByTitle(inbox ? "More options" : "Thread details", { exact: true });
    const panel = page.locator(inbox ? "dialog[data-inbox-menu]" : "[data-chat-menu]");
    for (const elapsed of [250, 50, 115]) {
      const trace = await trigger.evaluate(async (button, { inbox, elapsed }) => {
        const frame = () => new Promise(requestAnimationFrame);
        (button as HTMLElement).click();
        await frame();
        const menu = document.querySelector<HTMLElement>(inbox ? "dialog[data-inbox-menu]" : "[data-chat-menu]")!;
        const scrim = inbox ? menu : document.querySelector<HTMLElement>(".chat-menu-scrim")!;
        const sample = () => [
          Number(getComputedStyle(menu).opacity),
          Number(getComputedStyle(scrim, inbox ? "::backdrop" : null).opacity),
        ];
        const start = performance.now();
        // A busy browser can delay the first painted frame beyond 50ms.
        // Interrupt a visible entry, not a menu still at its starting style.
        while ((performance.now() - start < elapsed || sample()[0] === 0)
          && performance.now() - start < 3000) await frame();
        const values = [sample()];
        const dismiss = inbox ? menu.querySelector<HTMLElement>(".inbox-close")! : scrim;
        dismiss.click();
        await Promise.resolve();
        while (menu.isConnected && values.length < 90) {
          values.push(sample());
          await frame();
        }
        return values;
      }, { inbox, elapsed });
      await expect(panel).toHaveCount(0);
      expect(trace[0][0]).toBeGreaterThan(0);
      expect(trace.length, JSON.stringify({ inbox, elapsed, trace })).toBeGreaterThan(1);
      for (const [index, values] of trace.entries()) {
        if (!index) continue;
        for (const [i, opacity] of values.entries()) {
          expect(opacity, JSON.stringify(trace)).toBeLessThanOrEqual(trace[index - 1][i] + .025);
        }
      }
    }
    await trigger.click();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await trigger.click();
    expect(await panel.evaluate(el => el.getAnimations().length)).toBe(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
  expect(errors).toEqual([]);
});

test("panels finish one exit, reverse partial entry and respect reduced motion", async ({ page }) => {
  const { errors } = await openInbox(page);
  const panel = page.locator("[data-panel=CreateGroup]");
  for (const mode of ["open", "interrupt", "reduce"]) {
    if (mode === "reduce") await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByTitle("More options", { exact: true }).click();
    await page.locator(".inbox-menu-content").getByText("New group").click();
    await expect(panel).toBeAttached();
    const trace = await panel.evaluate(async (card, mode) => {
      const layer = card.closest<HTMLElement>(".motion-panel")!;
      const frame = () => new Promise(requestAnimationFrame);
      const alpha = () => Number(getComputedStyle(layer).opacity);
      const start = performance.now();
      while (alpha() < (mode === "interrupt" ? .15 : 1) && performance.now() - start < 2000) await frame();
      const values = [alpha()];
      layer.click();
      const inert = card.hasAttribute("inert");
      const closing = layer.getAnimations().some(a => a instanceof CSSTransition && a.transitionProperty === "opacity");
      while (layer.isConnected && values.length < 80) {
        values.push(alpha());
        await frame();
      }
      return { inert, closing, values };
    }, mode);
    expect(trace.inert).toBe(true);
    expect(trace.closing).toBe(mode !== "reduce");
    for (let i = 1; i < trace.values.length; i++) {
      expect(trace.values[i]).toBeLessThanOrEqual(trace.values[i - 1] + .025);
    }
    await expect(panel).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("Back cancels a loading panel without opening it when its code arrives", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  let resume!: () => void;
  const blocked = new Promise<void>(resolve => { resume = resolve; });
  const chunk = /\/CreateGroupModal(?:-[\w-]+\.js|\.jsx)(?:\?.*)?$/;
  await page.route(chunk, async route => {
    await blocked;
    await route.continue();
  });
  const { contact, errors } = await openInbox(page);
  await page.getByTitle("More options", { exact: true }).click();
  await page.locator(".inbox-menu-content").getByText("New group").click();
  const loading = page.locator(".fixed.inset-0.animate-backdropIn");
  await expect(loading).toBeVisible();
  await page.goBack();
  await expect(loading).toHaveCount(0);
  const loaded = page.waitForResponse(chunk);
  resume();
  await loaded;
  await contact.click();
  await expect(page.locator("[data-thread-scroll]")).toBeVisible();
  await expect(page.locator("[data-panel=CreateGroup]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("Back dismisses one panel through its exit and keeps the underlying route", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { contact, errors } = await openInbox(page);
  async function closePanel(name: string) {
    const panel = page.locator("[data-panel=" + name + "]");
    await expect(panel).toHaveCount(1);
    const layer = panel.locator("xpath=..");
    await expect(layer).toHaveCSS("opacity", "1");
    const node = await layer.elementHandle();
    await page.goBack();
    await expect(panel).toHaveCount(0);
    expect(await node!.evaluate(el => el.hasAttribute("data-closing"))).toBe(true);
  }
  await page.getByTitle("More options", { exact: true }).click();
  await page.locator(".inbox-menu-content").getByText("New group").click();
  await closePanel("CreateGroup");
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  const transcript = await thread.elementHandle();
  for (const [label, name] of [["Chat Theme", "ChatTheme"], ["Starred Messages", "Starred"]]) {
    await page.getByTitle("Thread details").click();
    await page.locator("[data-chat-menu]").getByText(label, { exact: true }).click();
    await closePanel(name);
    expect(await transcript!.evaluate(el => el.isConnected)).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("incoming bubbles preserve the pinned position, reading history and reduced motion", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 50 }, (_, i) => "Earlier " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  const receive = (id: string) => page.evaluate(async id => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const stack = document.querySelector("[data-message-stack]")!;
    const rows = useChatStore.getState().messages;
    const latest = stack.querySelectorAll(".msg-row");
    const last = latest[latest.length - 1];
    const y = () => last.getBoundingClientRect().top;
    const before = y();
    useChatStore.setState({ messages: [...rows, {
      ...rows.at(-1), _id: id, text: id, decryptedText: id, createdAt: new Date().toISOString(),
    }] });
    await Promise.resolve();
    const motion = stack.getAnimations()[0];
    if (motion) { motion.pause(); motion.currentTime = 0; }
    const start = y();
    motion?.finish();
    return { before, start, end: y(), moved: !!motion, retained: last.isConnected };
  }, id);
  const arrival = await receive("first-arrival");
  expect(arrival.retained).toBe(true);
  expect(arrival.moved).toBe(true);
  expect(Math.abs(arrival.before - arrival.start)).toBeLessThanOrEqual(1.5);
  expect(arrival.end).toBeLessThan(arrival.start);
  await thread.evaluate(el => { el.scrollTop = 0; });
  const jump = page.getByTitle("Scroll to bottom");
  await expect(jump).toBeVisible();
  expect((await receive("while-reading")).moved).toBe(false);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await jump.click();
  await expect(jump).toHaveCount(0);
  expect((await receive("reduced")).moved).toBe(false);
  await expect(thread.getByText("reduced", { exact: true })).toBeInViewport();
  expect(errors).toEqual([]);
});

test("scroll to latest keeps one jump control until the transcript arrives", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 50 }, (_, i) => "Message " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeVisible();
  // Wait for font metrics and the initial ResizeObserver bottom pin.
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect.poll(() => thread.evaluate(el => el.scrollTop > 24 &&
    el.scrollHeight - el.clientHeight - el.scrollTop <= 2)).toBe(true);
  await thread.evaluate(el => { el.scrollTop = 0; });
  const jump = page.getByTitle("Scroll to bottom");
  await expect(jump).toBeVisible();
  const remounts = await jump.evaluate(async button => {
    let count = 0;
    const observer = new MutationObserver(entries => {
      for (const entry of entries) for (const node of entry.addedNodes) {
        if (node instanceof HTMLButtonElement && node.title === button.title) count++;
      }
    });
    observer.observe(button.parentElement!, { childList: true });
    (button as HTMLButtonElement).click();
    const start = performance.now();
    while (document.querySelector('button[title="Scroll to bottom"]') || performance.now() - start < 250) {
      if (performance.now() - start > 4000) break;
      await new Promise(requestAnimationFrame);
    }
    observer.disconnect();
    return count;
  });
  await expect.poll(() => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  await expect(jump).toHaveCount(0);
  expect(remounts).toBe(0);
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

test("the call list filters missed calls and opens the corresponding contact", async ({ page, isMobile }) => {
  const { friend, user, errors } = await openInbox(page);
  await page.route("**/api/calls?limit=50", route => route.fulfill({ json: ["missed", "completed"].map((status, i) => ({
    _id: String(i + 1).padStart(24, "c"), callerId: friend, receiverId: user, status,
    callType: "audio", startedAt: new Date().toISOString(),
  })) }));
  await page.locator(isMobile ? '[data-mobile-nav="calls"]' : '[data-rail-tab="calls"]').click();
  const calls = page.locator(".call-page");
  await expect(calls.locator(".call-row")).toHaveCount(2);
  await calls.getByRole("button", { name: "Missed", exact: true }).click();
  await expect(calls.locator(".call-row")).toHaveCount(1);
  await calls.getByText(friend.username, { exact: true }).click();
  await expect(page.locator("[data-thread-scroll]")).toContainText("The lake trail");
  expect(errors).toEqual([]);
});

test("video preview follows a drag, settles in its corner and still swaps on tap", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  const { errors } = await openInbox(page);
  await page.evaluate(async () => {
    const { useCallStore } = await import("/src/store/useCallStore.js");
    const video = () => document.createElement("canvas").captureStream();
    useCallStore.setState({ callState: "connected", callType: "video", isVideoOff: false, isPeerVideoOff: false,
      localStream: video(), remoteStream: video(), peerUser: { name: "Ava Roy" } });
  });
  const preview = page.getByTitle("Swap Video", {exact:true});
  await expect(preview).toBeVisible();
  await preview.click({ trial: true });
  const box = (await preview.boundingBox())!;
  const stage = (await page.locator(".pc-stage").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + 35, stage.y + 60, {steps: 6});
  await expect(preview).toHaveCSS("transform", /matrix/);
  await page.mouse.up();
  await expect(preview).toHaveAttribute("data-corner", "tl");
  await expect(preview).toHaveCSS("transform", "none");
  await expect(preview).toContainText("You");
  await preview.click();
  await expect(preview).toContainText("Ava");
  expect(errors).toEqual([]);
});

test("voice activity animates without rendering the call on each sample and resets on mute", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium");
  const { errors } = await openInbox(page);
  await page.evaluate(async () => {
    const { useCallStore } = await import("/src/store/useCallStore.js");
    const stream = new MediaStream();
    let trackReads = 0, samples = 0;
    Object.defineProperty(stream, "getAudioTracks", { value: () => { trackReads++; return [{}]; } });
    Object.defineProperty(window, "audioStats", { get: () => ({ trackReads, samples }) });
    Object.defineProperty(window, "AudioContext", { value: class {
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createAnalyser() {
        return { frequencyBinCount: 32, disconnect() {},
          getByteFrequencyData(data: Uint8Array) { data.fill(++samples % 2 ? 110 : 15); } };
      }
      async close() {}
    } });
    useCallStore.setState({ callState: "connected", callType: "audio", remoteStream: stream,
      peerUser: { name: "Ava Roy" } });
  });
  const stats = () => page.evaluate(() => Reflect.get(window, "audioStats"));
  const wave = page.locator(".pc-wave");
  await expect.poll(() => wave.evaluate(el => Number(getComputedStyle(el).getPropertyValue("--level")))).toBeGreaterThan(0);
  const before = await stats();
  await expect.poll(async () => (await stats()).samples).toBeGreaterThan(before.samples + 5);
  expect((await stats()).trackReads - before.trackReads).toBeLessThan(3);
  await page.evaluate(async () => {
    const { useCallStore } = await import("/src/store/useCallStore.js");
    useCallStore.setState({ isPeerMuted: true });
  });
  await expect(wave).toHaveCount(0);
  await expect.poll(() => page.locator(".pc-halo").evaluate(el =>
    Number(getComputedStyle(el).getPropertyValue("--voice")))).toBe(0);
  expect(errors).toEqual([]);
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

test("thread search windows matches, wraps in both directions and returns to the reading position", async ({ page, isMobile }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 96 }, (_, i) => "Map stop " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  await thread.evaluate(el => { el.scrollTop = 95; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  if (isMobile) {
    await page.getByTitle("Thread details").click();
    await page.getByText("Find in Chat").click();
  } else await page.getByTitle("Search in thread").click();
  const search = page.getByPlaceholder("Search in conversation...");
  await search.fill("Map");
  await expect(page.getByText("1/96", { exact: true })).toBeVisible();
  const current = thread.locator('[aria-current="true"]');
  await expect(current).toBeInViewport();
  expect(await thread.locator("[data-bubble]").count()).toBeLessThan(32);
  await search.press("Shift+Enter");
  await expect(current).toContainText("Map stop 95");
  await expect(current).toBeInViewport();
  await search.press("Enter");
  await expect(current).toContainText("Map stop 0");
  await expect(current).toBeInViewport();
  await search.fill("Map stop 88");
  await expect(current).toContainText("Map stop 88");
  await search.fill("zzzzzz");
  await expect(page.getByText("No matching messages")).toBeVisible();
  await search.fill("Map");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeAttached();
  await expect.poll(() => thread.evaluate(el => el.scrollTop)).toBeCloseTo(95, 0);
  expect(errors).toEqual([]);
});

test("emoji picker stays off the startup path and opens on demand", async ({ page }) => {
  const pickerRequests: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/assets/emoji-picker-react.")) pickerRequests.push(request.url());
  });
  const { contact, errors } = await openInbox(page);
  await contact.click();
  const toggle = page.locator("#media-picker-button");
  await expect(toggle).toBeVisible();
  expect(pickerRequests).toEqual([]);
  await toggle.click();
  await expect(page.locator(".emoji-picker-container .EmojiPickerReact")).toBeVisible();
  await page.locator("#media-picker-popover button img.emoji").first().click();
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).not.toHaveValue("");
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
  // Media requests can bypass Playwright's network events in WebKit.
  // Check that the actual send clip starts playing.
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const result = play.call(this);
      if (this.src.endsWith("/pulse-send.wav")) {
        result.then(() => Reflect.set(window, "playedSendClip", true), () => {});
      }
      return result;
    };
  });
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
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "playedSendClip"))).toBe(true);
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
  if (isMobile) await recover.tap();
  else await recover.click();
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
  // Measure keyboard writes separately from the initial font and list layout.
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await expect.poll(() => thread.evaluate(el =>
    el.scrollTop > 24 && el.scrollHeight - el.clientHeight - el.scrollTop <= 2)).toBe(true);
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
  // An intermediate native textarea resize must not switch to reading mode.
  await expect.poll(() => page.locator("[data-thread-scroll]").evaluate(el =>
    el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  await expect(page.getByTitle("Scroll to bottom")).toHaveCount(0);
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

test("large updates lists mount a window and open the correct story after scrolling", async ({ page, isMobile }) => {
  const { errors } = await openInbox(page);
  await page.route("**/api/statuses", route => route.fulfill({ json: Array.from({length: 240}, (_, i) => ({
    _id: String(i + 1).padStart(24, "d"), userId: { _id: String(i + 1).padStart(24, "b"), username: "Hiker " + i },
    createdAt: new Date().toISOString(), text: "On trail " + i,
  })) }));
  await page.locator(isMobile ? '[data-mobile-nav="updates"]' : '[data-rail-tab="updates"]').click();
  const updates = page.locator(".updates-page");
  await expect(updates.getByText("Hiker 0", {exact:true})).toBeInViewport();
  expect(await updates.locator(".chat-avatar").count()).toBeLessThan(40);
  await updates.evaluate(el => { el.scrollTop = el.scrollHeight; });
  const last = updates.getByText("Hiker 239");
  await expect(last).toBeInViewport();
  await last.click();
  await expect(page.locator(".story-stage")).toContainText("On trail 239");
  expect(errors).toEqual([]);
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

test("voice note animation follows playback, speed, pause and seeking", async ({ page }, info) => {
  const { contact, errors } = await openInbox(page);
  await contact.click();
  await expect(page.locator("[data-thread-scroll]").getByText("Yes! Meet at the bridge?")).toBeVisible();
  // Serve the silent recording over HTTP like an uploaded note. WebKit on
  // Windows rejects blob URLs even when it can decode the same WAV over HTTP.
  const samples = 8000 * 20;
  const wav = Buffer.alloc(44 + samples);
  wav.write("RIFF"); wav.writeUInt32LE(samples + 36, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34);
  wav.write("data", 36); wav.writeUInt32LE(samples, 40);
  wav.fill(128, 44);
  const recording = info.outputPath("silence.wav");
  await writeFile(recording, wav);
  const url = "/" + path.relative(process.cwd(), recording).split(path.sep).join("/");
  await page.evaluate(async audio => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const rows = useChatStore.getState().messages;
    useChatStore.setState({ messages: [{ ...rows[0], text: "", decryptedText: "", audio }] });
  }, url);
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

for (const chat of ["direct", "saved", "group"]) {
test("sending animates only the new bubble and keeps history still through confirmation in " + chat, async ({ page }) => {
  const { contact, friend, user, errors } = await openInbox(page,
    Array.from({ length: 64 }, (_, i) => "Earlier ".repeat(i % 2 ? 16 : 1) + i), 0, chat === "group" ? 1 : 0);
  const group = chat === "group";
  const id = group ? "1".padStart(24, "c") : chat === "saved" ? user._id : friend._id;
  if (chat !== "direct") {
    await page.route("**/api/chat/" + id + "?type=" + (group ? "room" : "user"), route => route.fulfill({
      json: ["First", "Second", "Yes! Meet at the bridge?"].map((text, i) => ({
        _id: String(i + 10).padStart(24, "f"), text, createdAt: new Date().toISOString(),
        senderId: group && i === 1 ? friend : user, ...(group ? { roomId: id } : { receiverId: id }),
      })),
    }));
  }
  const pending: import("@playwright/test").Route[] = [];
  await page.route(group ? "**/api/chat/send" : "**/api/chat/send/" + id, route => { pending.push(route); });
  if (chat === "direct") await contact.click();
  else await page.locator(".inbox-stream").getByText(group ? "Group 0" : "Saved Messages", { exact: true }).click();
  const thread = page.locator("[data-thread-scroll]");
  const stack = thread.locator("[data-message-stack]");
  const field = page.locator(".composer-field textarea");
  const send = page.getByRole("button", { name: "Send message", exact: true });
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const gap = () => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
  for (const [index, text] of ["Short send", "Wrapped text ".repeat(15), "Another send"].entries()) {
    await field.fill(text);
    // WebKit sizes the field via ResizeObserver and a follow-up frame.
    await field.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    });
    await expect.poll(gap).toBeLessThanOrEqual(2);
    const positions = await send.evaluate(async button => {
      const list = document.querySelector("[data-message-stack]")!;
      const rows = Array.from(list.querySelectorAll(".msg-row"));
      const positions = () => rows.map(row => row.getBoundingClientRect().bottom);
      const before = positions();
      (button as HTMLButtonElement).click();
      await Promise.resolve();
      const first = positions();
      const bubble = list.querySelectorAll(".msg-row")[rows.length]?.querySelector("[data-bubble]");
      const newBubbleGlides = bubble?.getAnimations().some(a => a instanceof CSSAnimation && a.animationName === "bubbleGlide");
      let animatedStack = false;
      let drift = 0;
      const start = performance.now();
      do {
        animatedStack ||= list.getAnimations().length > 0;
        const current = positions();
        drift = Math.max(drift, ...current.map((y, i) => Math.abs(y - first[i])));
        await new Promise(requestAnimationFrame);
      } while (performance.now() - start < 300);
      return { newBubbleGlides, animatedStack, drift, advanced: first.at(-1)! < before.at(-1)!,
        retained: rows.every(row => row.isConnected) };
    });
    expect(positions.retained).toBe(true);
    expect(positions.newBubbleGlides).toBe(true);
    expect(positions.advanced).toBe(true);
    expect(positions.animatedStack).toBe(false);
    expect(positions.drift).toBeLessThanOrEqual(1);
    await expect.poll(() => pending.length).toBe(index + 1);
    const row = await stack.locator(".msg-row").last().elementHandle();
    const top = await row!.evaluate(el => el.getBoundingClientRect().top);
    const route = pending[index];
    await route.fulfill({ json: { ...route.request().postDataJSON(), _id: "sent-" + index,
      senderId: user._id, ...(group ? { roomId: id } : { receiverId: id }), createdAt: new Date().toISOString() } });
    await expect(stack.locator("#msg-sent-" + index)).toHaveCount(1);
    expect(await row!.evaluate(el => el.isConnected)).toBe(true);
    expect(await row!.evaluate(el => el.getBoundingClientRect().top)).toBeCloseTo(top, 0);
    expect(await stack.evaluate(el => el.getAnimations().length)).toBe(0);
    await expect.poll(gap).toBeLessThanOrEqual(2);
  }
  expect(errors).toEqual([]);
});
}

test("a burst of arrivals trims offscreen history only after settling", async ({ page }) => {
  const { contact, errors } = await openInbox(page, Array.from({ length: 80 }, (_, i) => "History " + i));
  await contact.click();
  const thread = page.locator("[data-thread-scroll]");
  await expect(thread.getByText("Yes! Meet at the bridge?")).toBeInViewport();
  const rows = thread.locator(".msg-row");
  const initial = await rows.count();
  const first = await rows.first().elementHandle();
  const last = await rows.last().elementHandle();
  const append = () => page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const messages = useChatStore.getState().messages;
    const extra = Array.from({ length: 9 }, (_, i) => ({
      ...messages.at(-1), _id: "added-" + (messages.length + i), text: "New " + i,
      createdAt: new Date().toISOString(),
    }));
    useChatStore.setState({ messages: [...messages, ...extra] });
    await Promise.resolve();
    return document.querySelectorAll("[data-message-stack] .msg-row").length;
  });
  expect(await append()).toBe(initial + 9);
  await expect(rows).toHaveCount(initial);
  expect(await first!.evaluate(el => el.isConnected)).toBe(false);
  expect(await last!.evaluate(el => el.isConnected)).toBe(true);
  await expect.poll(() => thread.evaluate(el =>
    el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  const anchor = await rows.first().elementHandle();
  expect(await append()).toBe(initial + 9);
  await page.waitForTimeout(900);
  expect(await anchor!.evaluate(el => el.isConnected)).toBe(true);
  expect(await thread.evaluate(el => el.scrollTop)).toBe(0);
  expect(errors).toEqual([]);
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

test("inbox keyboard moves only the bottom controls and keeps search and wallpaper steady", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { errors } = await openInbox(page);
  const field = page.getByLabel("Search conversations and contacts");
  const nav = page.locator(".inbox-nav");
  const art = page.locator(".inbox > .pulse-backdrop");
  const fade = page.locator(".inbox-nav-fade");
  const viewport = page.viewportSize()!;
  const top = () => nav.evaluate(node => node.getBoundingClientRect().top);
  const artHeight = () => art.evaluate(node => node.getBoundingClientRect().height);
  const start = await top();
  const fullHeight = await artHeight();
  const smaller = 440;
  const begin = (from: number, to: number) => page.evaluate(([from, to]) => {
    window.dispatchEvent(new CustomEvent("pulse:keyboard-motion", {
      detail: { from: Math.round(from * devicePixelRatio), to: Math.round(to * devicePixelRatio),
        duration: 1000, started: Date.now(), curve: [0, .5, 1] },
    }));
  }, [from, to]);
  await field.focus();
  const fieldTop = await field.evaluate(node => node.getBoundingClientRect().top);
  await begin(viewport.height, smaller);
  await expect.poll(top).toBeLessThan(start - 20);
  expect(await fade.evaluate(node => node.getAnimations().length)).toBe(1);
  await page.setViewportSize({ ...viewport, height: smaller });
  await expect.poll(() => nav.evaluate(node => node.getAnimations().length)).toBe(0);
  await expect.poll(artHeight).toBe(fullHeight);
  expect(await field.evaluate(node => node.getBoundingClientRect().top)).toBe(fieldTop);
  await expect(nav).toBeInViewport();
  await begin(smaller, viewport.height);
  await page.setViewportSize(viewport);
  await expect.poll(top).toBe(start);
  await expect(field).toBeFocused();
  await begin(viewport.height, smaller);
  await field.blur();
  await expect.poll(() => nav.evaluate(node => node.getAnimations().length)).toBe(0);
  await begin(viewport.height, smaller);
  expect(await fade.evaluate(node => node.getAnimations().length)).toBe(0);
  await field.focus();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await begin(viewport.height, smaller);
  expect(await nav.evaluate(node => node.getAnimations().some(a => !(a instanceof CSSAnimation)))).toBe(false);
  expect(errors).toEqual([]);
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
  const begin = (from: number, to: number, hold = false) => page.evaluate(({ from, to, hold }) => {
    const ratio = devicePixelRatio;
    window.dispatchEvent(new CustomEvent("pulse:keyboard-motion", {
      detail: { from: Math.round(from * ratio), to: Math.round(to * ratio),
        duration: 1000, started: Date.now(), curve: [0, .5, 1] },
    }));
    // Exercise cancellation at a known point, even on a busy WebKit worker
    // where polling can miss the entire simulated keyboard animation.
    if (hold) {
      const motion = document.querySelector(".composer-dock-wrapper")!.getAnimations()[0];
      motion.pause();
      motion.currentTime = 500;
    }
  }, { from, to, hold });
  const top = () => dock.evaluate(el => el.getBoundingClientRect().top);
  const normal = await top();
  const header = page.locator(".thread-head");
  const fixed = await header.evaluate(el => el.getBoundingClientRect().top);
  await begin(full, reduced);
  await expect.poll(top, { timeout: 2500 }).toBeLessThan(normal - 50);
  expect(await thread.evaluate(el => el.firstElementChild!.getAnimations().length)).toBe(1);
  expect(await header.evaluate(el => el.getBoundingClientRect().top)).toBe(fixed);
  // Observe the handoff itself. The next ResizeObserver already hides a
  // transient one-keyboard-height gap by the time a normal poll runs.
  await thread.evaluate(el => window.addEventListener("resize", () => {
    Reflect.set(el, "openGap", el.scrollHeight - el.clientHeight - el.scrollTop);
  }, { once: true }));
  await height(reduced);
  await expect.poll(() => thread.evaluate(el => Reflect.get(el, "openGap"))).toBeLessThanOrEqual(2);
  await expect.poll(async () => Math.abs(await top() - (normal - 270))).toBeLessThan(2);
  await expect.poll(() => dock.evaluate(el => el.getAnimations().length)).toBe(0);
  await begin(reduced, full);
  // The new viewport dimensions can be readable before resize dispatch.
  // Capture the dock position in that first resize, before the next paint.
  await dock.evaluate(el => window.addEventListener("resize", () => {
    Reflect.set(el, "firstResizeTop", el.getBoundingClientRect().top);
  }, { once: true }));
  await height(full);
  await expect.poll(() => dock.evaluate(el => Reflect.get(el, "firstResizeTop"))).toBeLessThan(normal - 5);
  await expect.poll(async () => Math.abs(await top() - normal)).toBeLessThan(2);
  await expect(field).toBeFocused();
  await expect.poll(() => thread.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(2);

  // Reading history must not animate it out from under the user. A
  // cancelled transition must release the dock even without a resize.
  await thread.evaluate(el => { el.scrollTop = 0; });
  await expect(page.getByTitle("Scroll to bottom")).toBeVisible();
  await begin(full, reduced, true);
  expect(Math.abs((await top()) - (normal - 135))).toBeLessThan(2);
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
      // WebKit on Windows exposes Touch but does not allow constructing it.
      const point = { identifier: 1, target: el, clientX, clientY: 300 };
      el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), {
        touches: type === "touchcancel" ? [] : [point], changedTouches: [point],
      }));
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

test("phone inbox settles and sheets slide without resampling the backdrop", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  const { errors } = await openInbox(page);
  await page.evaluate(() => document.documentElement.setAttribute("data-ambient", ""));
  const backdrop = page.locator(".inbox > .pulse-backdrop");
  const pulses = await backdrop.evaluate(el => el.getAnimations({ subtree: true })
    .filter(a => a instanceof CSSAnimation && a.animationName.startsWith("pulse-"))
    .map(a => a.effect!.getTiming().iterations));
  expect(pulses.length).toBeGreaterThan(0);
  expect(pulses.every(n => n === 1)).toBe(true);
  await expect(page.locator(".inbox-nav")).toHaveCSS("backdrop-filter", "none");
  const trigger = page.getByTitle("More options", { exact: true });
  await expect(trigger).toHaveCSS("transition-property", "none");
  await trigger.click();
  const menu = page.locator("dialog[data-inbox-menu]");
  await expect(menu).toHaveCSS("backdrop-filter", "none");
  await expect(menu).toHaveCSS("box-shadow", "none");
  const shortcuts = await menu.locator(".inbox-shortcuts button").evaluateAll(buttons =>
    buttons.map(el => ({ height: el.clientHeight, edge: getComputedStyle(el, "::after").content })));
  expect(shortcuts.length).toBeGreaterThan(0);
  expect(shortcuts.every(s => s.height >= 44 && s.edge === "none")).toBe(true);
  await expect(menu).toHaveCSS("will-change", /transform/);
  await menu.getByText("Settings", { exact: true }).click();
  const sheet = page.locator(".settings-overlay .settings-layout");
  await expect(sheet).toHaveCSS("will-change", "transform");
  const tabs = page.getByRole("group", { name: "Settings categories" });
  for (const tab of ["privacy", "appearance"]) {
    const button = tabs.locator(`[data-settings-tab="${tab}"]`);
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => button.evaluate(el => {
      const line = el.parentElement!.querySelector(".sliding-indicator")!.getBoundingClientRect();
      const target = el.getBoundingClientRect();
      return Math.max(Math.abs(target.x - line.x), Math.abs(target.width - line.width));
    })).toBeLessThan(1);
  }
  await sheet.getByTitle("Close", { exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await expect(page.getByTitle("More options", { exact: true })).toBeVisible();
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
