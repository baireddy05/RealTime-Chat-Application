import { test, expect, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });
const user = { _id: "000000000000000000000001", username: "Maya Joshi" };
const friend = { _id: "aaaaaaaaaaaaaaaaaaaaa501", username: "Ava Roy" };
const id = "bbbbbbbbbbbbbbbbbbbbbbb1";
const pin = { lat: 40.7851, lng: -73.9683 };

async function setup(page: Page, live = false) {
  test.setTimeout(100000);
  page.setDefaultTimeout(30000);
  const sent: any[] = [], updates: any[] = [], errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(point => {
    localStorage.setItem("pulse_custom_server_url", location.origin);
    const state = window as any;
    state.cleared = [];
    Object.defineProperty(navigator, "geolocation", { value: {
      getCurrentPosition(ok, fail) {
        if (state.denied) return fail({ code: 1 });
        ok({ coords: { latitude: point.lat, longitude: point.lng, accuracy: 75 }, timestamp: Date.now() });
      },
      watchPosition(ok, fail) {
        state.move = (lat: number) => ok({ coords: { latitude: lat, longitude: point.lng } });
        state.deny = () => fail({ code: 1 });
        return 0;
      },
      clearWatch(n) { state.cleared.push(n); },
    } });
  }, pin);
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/auth/check", route => route.fulfill({ json: user }));
  await page.route("**/api/friends", route => route.fulfill({ json: [friend] }));
  await page.route("**/api/chat/send/**", route => {
    const data = route.request().postDataJSON();
    sent.push(data);
    return route.fulfill({ json: { ...data, _id: id, createdAt: new Date().toISOString(), senderId: user._id, receiverId: friend._id } });
  });
  await page.route("**/api/chat/message/*/location", route => {
    const location = route.request().postDataJSON();
    updates.push(location);
    return route.fulfill({ json: { location } });
  });
  await page.route("**/api/chat/message/*/stop-live", route =>
    route.fulfill({ json: { liveUntil: new Date().toISOString() } }));
  if (!process.env.PULSE_REAL_TILES) await page.route("https://tile.openstreetmap.org/**", route =>
    route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#f2efe9"/><path d="M40 0L150 256M0 150L256 60" stroke="#bdafa1" stroke-width="5"/></svg>' }));
  await page.route("https://nominatim.openstreetmap.org/**", route => route.fulfill({ json: { address: { leisure: "Central Park", city: "New York" } } }));
  await page.goto("/");
  await page.getByText(friend.username, { exact: true }).first().click();
  async function open(isLive: boolean) {
    await page.getByLabel("Attach file or media").click();
    await page.getByRole("button", { name: isLive ? "Live location" : "Location", exact: true }).click();
  }
  await open(live);
  const sheet = page.locator("dialog.geo-sheet");
  await expect(sheet).toBeVisible();
  return { sent, updates, errors, sheet, open };
}

test("current pin keeps its coordinates through zoom, address lookup and a failed send", async ({ page }, info) => {
  const { sheet, sent, errors } = await setup(page);
  await expect(sheet.getByText("Accuracy ±75 m")).toBeVisible();
  await expect(sheet.locator(".geo-tiles img").first()).toHaveAttribute("src", /tile.openstreetmap.org\/15/);
  await sheet.getByLabel("Zoom in").click();
  await expect(sheet.locator(".geo-tiles img").first()).toHaveAttribute("src", /tile.openstreetmap.org\/16/);
  await sheet.getByText("Find address").click();
  await expect(sheet.getByText("Central Park")).toBeVisible();
  await sheet.getByLabel("Location note").fill("Meet at the bridge");
  await page.route("**/api/chat/send/**", route => route.fulfill({ status: 400, json: {} }), { times: 1 });
  await sheet.getByText("Send current location").click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  await expect(sheet.getByLabel("Location note")).toHaveValue("Meet at the bridge");
  await sheet.getByText("Send current location").click();
  await expect(sheet).toHaveCount(0);
  expect(sent[0].location).toEqual({ ...pin, name: "Central Park", address: "New York" });
  expect(sent[0].liveUntil).toBeUndefined();
  await page.getByLabel("View location").click();
  await expect(sheet.getByText("Directions")).toHaveAttribute("href", /40.7851,-73.9683/);
  if (process.env.PULSE_UI_SHOTS) await page.screenshot({ scale: "css", path: "node_modules/view-" + info.project.name + ".png" });
  await sheet.getByLabel("Close location").click();
  expect(errors).toEqual([]);
});

test("live shortcut previews duration, follows movement and clears watch zero when stopped in viewer", async ({ page }, info) => {
  const { sheet, sent, updates, errors } = await setup(page, true);
  await expect(sheet.getByRole("button", { name: "Live", exact: true })).toHaveAttribute("aria-pressed", "true");
  await sheet.getByText("1 hour").click();
  await expect.poll(() => sheet.locator(".geo-tiles img").evaluateAll(images => images.length > 0 && images.every(i => (i as HTMLImageElement).naturalWidth > 0))).toBeTruthy();
  if (process.env.PULSE_UI_SHOTS) await page.screenshot({ scale: "css", path: "node_modules/loc-" + info.project.name + ".png" });
  await sheet.getByText("Share live location").click();
  await expect(page.locator(".geo-bar")).toContainText("Ava Roy");
  expect(Date.parse(sent[0].liveUntil) - Date.now()).toBeGreaterThan(3500000);
  if (process.env.PULSE_UI_SHOTS) await page.screenshot({ scale: "css", path: "node_modules/card-" + info.project.name + ".png" });
  await page.getByLabel("View location").click();
  await page.evaluate(() => (window as any).move(40.79));
  await expect(sheet.getByText("Directions")).toHaveAttribute("href", /40.79,-73.9683/);
  await sheet.getByLabel("Stop sharing").click();
  await expect(sheet.getByText(/Live sharing ended/)).toBeVisible();
  await expect(page.locator(".geo-bar")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([0]);
  expect(updates).toEqual([{ lat: 40.79, lng: pin.lng }]);
  expect(errors).toEqual([]);
});

test("refresh never submits stale coordinates, map failures don't prevent sending", async ({ page }) => {
  const { sheet, sent } = await setup(page);
  await page.route("https://tile.openstreetmap.org/**", route => route.abort());
  await sheet.getByLabel("Zoom out").click();
  await expect(sheet.getByText("Map unavailable")).toBeVisible();
  await page.evaluate(() => { (window as any).denied = true; });
  await sheet.getByLabel("Refresh location").click();
  await expect(sheet.getByText(/Allow location access/)).toBeVisible();
  await expect(sheet.getByText("Send current location")).toBeDisabled();
  await page.evaluate(() => { (window as any).denied = false; });
  await sheet.getByText("Try again").click();
  await sheet.getByText("Send current location").click();
  await expect(sheet).toHaveCount(0);
  expect(sent[0].location).toEqual(pin);
});

test("an open recipient map follows updates, ignores late echoes and never offers Stop", async ({ page }) => {
  const { sheet, errors } = await setup(page);
  await sheet.getByLabel("Close location").click();
  await page.evaluate(async ({ id, friend, user, pin }) => {
    const path = "/src/store/useChatStore.js";
    const { useChatStore } = await import(path);
    const liveUntil = new Date(Date.now() + 900000).toISOString();
    useChatStore.setState({ messages: [{
      _id: id, location: { ...pin, name: "Old address" }, liveUntil, createdAt: new Date().toISOString(),
      senderId: friend._id, receiverId: user._id,
    }] });
    (window as any).update = (lat: number, stopped = false) => {
      useChatStore.getState().applyLocation({
        messageId: id, location: { ...pin, lat }, liveUntil: stopped ? new Date().toISOString() : liveUntil,
      });
    };
  }, { id, friend, user, pin });
  await page.getByLabel("View location").click();
  await expect(sheet.getByText("Old address")).toHaveCount(0);
  await expect(sheet.getByLabel("Stop sharing")).toHaveCount(0);
  await page.evaluate(() => (window as any).update(41));
  await expect(sheet.getByText("Directions")).toHaveAttribute("href", /41,-73.9683/);
  await page.evaluate(() => { (window as any).update(42, true); (window as any).update(43); });
  await expect(sheet.getByText(/Live sharing ended/)).toBeVisible();
  await expect(sheet.getByText("Directions")).toHaveAttribute("href", /42,-73.9683/);
  expect(errors).toEqual([]);
});

test("a failed stop clears GPS immediately and allows retry", async ({ page }) => {
  const { sheet } = await setup(page, true);
  await page.route("**/api/chat/message/*/stop-live", route => route.abort(), { times: 1 });
  await sheet.getByText("Share live location").click();
  await page.getByLabel("View location").click();
  await sheet.getByLabel("Stop sharing").click();
  await expect(sheet.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([0]);
  await sheet.getByText("Retry stop").click();
  await expect(sheet.getByText(/Live sharing ended/)).toBeVisible();
});

test("live sharing respects disappearing messages and stays controllable in the inbox", async ({ page, isMobile }) => {
  const { sheet, sent, errors } = await setup(page, true);
  await sheet.getByLabel("Close location").click();
  await page.evaluate(async () => {
    const path = "/src/store/useChatStore.js";
    const { useChatStore } = await import(path);
    useChatStore.setState({ disappearingTimer: 300 });
  });
  await page.getByLabel("Attach file or media").click();
  await page.getByRole("button", { name: "Location", exact: true }).click();
  await sheet.getByRole("button", { name: "Live", exact: true }).click();
  await sheet.getByText("8 hours").click();
  await sheet.getByText("Share live location").click();
  await expect(page.locator(".geo-bar")).toContainText("5 min left");
  expect(Date.parse(sent[0].liveUntil) - Date.now()).toBeLessThanOrEqual(300000);
  if (isMobile) await page.getByLabel("Back to conversations").click();
  await page.locator(".geo-bar").getByLabel("Stop sharing").click();
  await expect(page.locator(".geo-bar")).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).cleared)).toEqual([0]);
  expect(errors).toEqual([]);
});
