import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

async function openInbox(page: import("@playwright/test").Page, history: string[] = []) {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  const user = { _id: "000000000000000000000001", username: "Maya Joshi" };
  const friend = { _id: "aaaaaaaaaaaaaaaaaaaaa501", username: "Ava Roy" };
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("pulse_custom_server_url", location.origin));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/check", route => route.fulfill({ json: user }));
  await page.route("**/api/friends", route => route.fulfill({ json: [friend] }));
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


test("composer grows and shrinks, and keeps one bubble through send confirmation", async ({ page }) => {
  const history = Array.from({ length: 24 }, (_, i) => "Earlier message " + i);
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
  acknowledge();
  await expect(page.locator("#msg-" + id)).toBeVisible();
  expect(await optimistic!.evaluate(el => el.isConnected)).toBe(true);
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
