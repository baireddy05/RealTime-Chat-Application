import path from "node:path";
import { test, expect, type Page } from "@playwright/test";

const LOGO_PATH = path.resolve(import.meta.dirname, "../public/logo.png");
const PHOTO_PATH = path.resolve(import.meta.dirname, "../src/assets/smoked-glass.webp");

test.setTimeout(90000);
test.use({ serviceWorkers: "block" });
const user = { _id: "000000000000000000000001", username: "Maya Joshi" };
const friend = { _id: "aaaaaaaaaaaaaaaaaaaaa501", username: "Ava Roy" };

async function openChat(page: Page, items: object[]) {
  await page.addInitScript(() => localStorage.setItem("pulse_custom_server_url", location.origin));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/check", route => route.fulfill({ json: user }));
  await page.route("**/api/friends", route => route.fulfill({ json: [friend] }));
  await page.route("**/api/chat/" + friend._id + "?type=user", route => route.fulfill({
    json: items.map((item, i) => ({
      _id: String(i + 10).padStart(24, "f"), text: "", createdAt: new Date(Date.now() - (items.length - i) * 1000).toISOString(),
      senderId: friend._id, receiverId: user._id, ...item,
    })),
  }));
  await page.route("**/sample.gif", route => route.fulfill({
    contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"),
  }));
  await page.route("**/api/upload/file/abc", route => route.fulfill({ path: LOGO_PATH, contentType: "image/png" }));
  await page.goto("/");
  await page.getByText(friend.username, { exact: true }).first().click();
  return page.getByRole("dialog", { name: "Media viewer", exact: true });
}

test.describe("desktop media toolbar", () => {
  test.use({ viewport: { width: 1534, height: 814 }, deviceScaleFactor: 1.25 });

  test("GIF actions and rotation controls stay centered at 125% scaling", async ({ page, isMobile }) => {
    test.skip(isMobile, "Desktop layout");
    const viewer = await openChat(page, [{ image: "https://media.example.test/sample.gif" }]);
    await page.getByRole("button", { name: "Expand GIF" }).press("Enter");
    await expect(viewer.getByRole("img", { name: "GIF" })).toBeVisible();
    await expect(viewer.getByRole("link", { name: "Open original" })).toBeVisible();
    await page.mouse.move(0, 0);
    const icons = viewer.locator(".mv-actions svg, .mv-tools svg");
    await expect(icons).toHaveCount(8);
    const buttons = await icons.evaluateAll(nodes => nodes.map(icon => {
      const control = icon.closest("button, a")!;
      const box = control.getBoundingClientRect();
      const glyph = icon.getBoundingClientRect();
      return {
        label: control.getAttribute("aria-label"),
        offsetX: glyph.x + glyph.width / 2 - box.x - box.width / 2,
        offsetY: glyph.y + glyph.height / 2 - box.y - box.height / 2,
        width: box.width, height: box.height, fill: getComputedStyle(control).backgroundColor,
      };
    }));
    for (const button of buttons) {
      expect(Math.abs(button.offsetX), button.label).toBeLessThan(1);
      expect(Math.abs(button.offsetY), button.label).toBeLessThan(1);
      expect(button.width).toBe(button.height);
      expect(button.width).toBeLessThanOrEqual(40);
      expect(button.fill).toBe("rgba(0, 0, 0, 0)");
    }
    if (process.env.PULSE_UI_SHOTS) {
      await viewer.locator(".mv-actions").screenshot({ path: "node_modules/mv-actions.png", animations: "disabled" });
      await viewer.locator(".mv-tools").screenshot({ path: "node_modules/mv-tools.png", animations: "disabled" });
    }
  });
});

test("gallery keeps message identity and supports gestures, tools and nested forwarding", async ({ page }, info) => {
  const image = "/gallery-photo.webp";
  await page.route("**/gallery-photo.webp", route => route.fulfill({ path: PHOTO_PATH }));
  const viewer = await openChat(page, [
    { image, text: "First caption" }, { image, text: "Evening light" },
    { image: "/sample.gif" }, { image: "/logo.png", isSticker: true },
    { file: { url: "/api/upload/file/abc", name: "logo.png", fileType: "image/png" } },
    { image, viewOnce: true, senderId: user._id, receiverId: friend._id },
  ]);
  const action = (name: string) => viewer.getByRole("button", { name, exact: true });
  await page.getByRole("button", { name: "Expand photo", exact: true }).nth(1).click();
  await expect(viewer.getByText("Evening light")).toBeVisible();
  await expect(action("Photo 2 of 5")).toHaveAttribute("aria-current", "true");
  await expect(action("Reset view")).toHaveText("100%");
  if (info.project.use.isMobile) {
    for (const name of ["Download", "Close viewer", "Zoom in", "Rotate right"]) {
      const box = await action(name).boundingBox();
      expect(box?.width, name).toBeGreaterThanOrEqual(44);
      expect(box?.height, name).toBeGreaterThanOrEqual(44);
    }
  }
  if (process.env.PULSE_UI_SHOTS) {
    await page.screenshot({ path: "node_modules/mv-" + info.project.name + ".png", animations: "disabled", scale: "css" });
  }
  await action("Zoom in").click();
  await expect(action("Reset view")).toHaveText("150%");
  await action("Rotate right").click();
  const photo = viewer.getByRole("img", { name: "Photo", exact: true });
  await expect(photo).toHaveAttribute("style", /rotate\(90deg\)/);
  await action("Reset view").click();
  await expect(action("Reset view")).toHaveText("100%");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer.getByText("First caption")).toBeVisible();
  await expect(photo).toBeVisible();
  const rect = await photo.boundingBox();
  const x = rect!.x + rect!.width / 2, y = rect!.y + rect!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 85, y, { steps: 6 });
  await page.mouse.up();
  await expect(viewer.getByText("Evening light")).toBeVisible();
  await action("Next media").click();
  await expect(viewer.getByRole("img", { name: "GIF" })).toBeVisible();
  await action("Sticker 4 of 5").click();
  await expect(viewer.getByRole("img", { name: "Sticker" })).toBeVisible();
  await action("Forward").click();
  const share = page.getByRole("dialog", { name: "Forward media" });
  await expect(share.getByText("Saved Messages")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share).toHaveCount(0);
  await action("Next media").click();
  await expect(photo).toHaveAttribute("src", /^blob:/);
  await expect(photo).toBeVisible();
  await action("Close viewer").click();
  await expect(viewer).toHaveCount(0);
  await page.getByRole("button", { name: "Expand photo", exact: true }).last().click();
  await expect(viewer.getByText(/View once/)).toBeVisible();
  await expect(action("Download")).toHaveCount(0);
  await expect(action("Forward")).toHaveCount(0);
  await expect(action("Next media")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
});

test("failed uploads can retry, zoom, pan and save the original file", async ({ page }) => {
  const viewer = await openChat(page, [
    { file: { url: "/api/upload/file/abc", name: "Pulse.png", fileType: "image/png" } },
  ]);
  await page.route("**/api/upload/file/abc", route => route.fulfill({ status: 404 }), { times: 1 });
  await page.getByRole("button", { name: "Expand photo" }).click();
  await viewer.getByRole("button", { name: "Try again" }).click();
  const photo = viewer.getByRole("img", { name: "Photo" });
  await expect(photo).toBeVisible();
  await photo.dblclick();
  await expect(viewer.getByRole("button", { name: "Reset view" })).toHaveText("250%");
  const box = await photo.boundingBox();
  const x = box!.x + box!.width / 2, y = box!.y + box!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 55, y, { steps: 5 });
  await page.mouse.up();
  await expect(photo).toHaveAttribute("style", /translate3d\(5\d(\.\d+)?px/);
  const download = page.waitForEvent("download");
  await viewer.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("Pulse.png");
});

test("pinching a sticker keeps its type when forwarded", async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== "chromium" || !isMobile, "Exercises two touch points through mobile Chromium");
  const viewer = await openChat(page, [{ image: "/logo.png", isSticker: true }]);
  await page.route("**/api/chat/send/" + user._id, route => route.fulfill({ json: { _id: "saved" } }));
  await page.getByRole("button", { name: "Expand sticker" }).tap();
  const sticker = viewer.getByRole("img", { name: "Sticker" });
  await expect(sticker).toBeVisible();
  const rect = await sticker.boundingBox();
  const x = Math.round(rect!.x + rect!.width / 2), y = Math.round(rect!.y + rect!.height / 2);
  const session = await page.context().newCDPSession(page);
  const fingers = (d: number) => [{ id: 1, x: x - d, y }, { id: 2, x: x + d, y }];
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(42) });
  await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(84) });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
  await expect(viewer.getByRole("button", { name: "Reset view" })).toHaveText("200%");
  await viewer.getByRole("button", { name: "Forward" }).tap();
  const share = page.getByRole("dialog", { name: "Forward media" });
  await share.getByText("Saved Messages").tap();
  const request = page.waitForRequest("**/api/chat/send/" + user._id);
  await share.getByRole("button", { name: "Send to Saved Messages" }).tap();
  expect((await request).postDataJSON()).toMatchObject({ image: "/logo.png", isSticker: true, isForwarded: true });
  await expect(share).toHaveCount(0);
  await expect(sticker).toBeVisible();
});

test("video notes resume in the expanded player and pause inline", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Uses the Chromium WebM recorder");
  let video: Buffer;
  await page.route("**/note.webm", async route => {
    video ??= Buffer.from(await page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      const stream = canvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const bytes = new Promise<number[]>(resolve => {
        recorder.ondataavailable = async e => resolve(Array.from(new Uint8Array(await e.data.arrayBuffer())));
      });
      recorder.start();
      for (let i = 0; i < 10; i++) {
        canvas.getContext("2d")!.fillRect(i * 5, 0, 10, 10);
        await new Promise(resolve => setTimeout(resolve, 80));
      }
      recorder.stop();
      stream.getTracks().forEach(track => track.stop());
      return bytes;
    }));
    await route.fulfill({ contentType: "video/webm", body: video });
  });
  const viewer = await openChat(page, [{ videoNote: "/note.webm" }]);
  const inline = page.locator("video[src='/note.webm']").first();
  await expect.poll(() => inline.evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
  await inline.evaluate((el: HTMLVideoElement) => el.play());
  await page.getByRole("button", { name: "Expand video note" }).click();
  await expect(viewer.locator("video[controls]")).toBeVisible();
  expect(await inline.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
  await expect.poll(() => viewer.locator("video").evaluate((el: HTMLVideoElement) => el.readyState)).toBeGreaterThan(0);
  await expect(viewer.getByRole("button", { name: "Zoom in" })).toHaveCount(0);
});
