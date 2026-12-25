import { expect, test, type Page, type Route } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const ME = {
  _id: "507f1f77bcf86cd799439001",
  id: "507f1f77bcf86cd799439001",
  username: "Rithwik",
  email: "rithwik@example.com",
  profilePic: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  bio: "Testing emojis",
  status: "💻 Coding: Available",
  chatPreferences: {},
};

const PEER = {
  _id: "507f1f77bcf86cd799439002",
  username: "baireddy",
  email: "baireddy@example.com",
  profilePic: "",
  bio: "",
  status: "",
};

function seedMessages() {
  const base = Date.now() - 10 * 60 * 1000;
  return [
    {
      _id: "607f1f77bcf86cd799439011",
      senderId: ME._id,
      receiverId: PEER._id,
      text: "Hello team!",
      createdAt: new Date(base).toISOString(),
      reactions: [{ userId: ME._id, username: ME.username, emoji: "😂" }],
      readBy: [PEER._id],
      deliveries: [{ userId: PEER._id, at: new Date(base + 1000).toISOString() }],
      reads: [{ userId: PEER._id, at: new Date(base + 2000).toISOString() }],
    },
    {
      _id: "607f1f77bcf86cd799439012",
      senderId: PEER._id,
      receiverId: ME._id,
      text: "Group style reactions",
      createdAt: new Date(base + 30000).toISOString(),
      reactions: [
        { userId: ME._id, username: ME.username, emoji: "😂" },
        { userId: PEER._id, username: PEER.username, emoji: "😂" },
        { userId: PEER._id, username: PEER.username, emoji: "❤️" },
      ],
    },
    {
      _id: "607f1f77bcf86cd799439013",
      senderId: ME._id,
      receiverId: PEER._id,
      text: "😄😄😄😄",
      createdAt: new Date(base + 60000).toISOString(),
      reactions: [],
    },
  ];
}

async function setupMockedApp(page: Page, options: { reactHandler?: (route: Route) => Promise<void> } = {}) {
  const messages = seedMessages();

  // Stub socket.io requests cleanly so the app never waits on a live backend.
  await page.route("**/socket.io/**", (route) => route.abort());
  // Keep remote emoji CDN fetches instant and offline-safe (1x1 transparent PNG).
  const tinyPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  await page.route("https://cdn.jsdelivr.net/**", (route) =>
    route.fulfill({ contentType: "image/png", body: tinyPng })
  );

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;

    if (p === "/api/auth/check") {
      return route.fulfill({ json: ME });
    }
    if (p === "/api/chat/sync-state") {
      return route.fulfill({
        json: { archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} },
      });
    }
    if (p === "/api/chat/users" || p === "/api/friends") {
      return route.fulfill({ json: [PEER] });
    }
    if (p === "/api/chat/rooms") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/statuses") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/calls") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/friends/requests") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/chat/labels") {
      return route.fulfill({ json: [] });
    }
    if (p === `/api/chat/${PEER._id}` && req.method() === "GET") {
      return route.fulfill({ json: messages });
    }
    if (p.endsWith("/read") && req.method() === "POST") {
      return route.fulfill({ json: { ok: true } });
    }
    const reactMatch = p.match(/^\/api\/chat\/([^/]+)\/react$/);
    if (reactMatch && req.method() === "POST") {
      if (options.reactHandler) return options.reactHandler(route);
      const msg = messages.find((m) => m._id === reactMatch[1]);
      const { emoji } = req.postDataJSON() || {};
      if (msg && emoji) {
        const idx = msg.reactions.findIndex((r) => r.userId === ME._id && r.emoji === emoji);
        if (idx > -1) msg.reactions.splice(idx, 1);
        else msg.reactions.push({ userId: ME._id, username: ME.username, emoji });
      }
      return route.fulfill({ json: { messageId: reactMatch[1], reactions: msg?.reactions || [] } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  await expect(page.getByText(PEER.username, { exact: true }).first()).toBeVisible();
  return messages;
}

test("mobile header hides duplicate status icon while bottom Updates tab remains", async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await setupMockedApp(page);
  await expect(page.getByRole("button", { name: "Status Stories" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Updates", exact: true })).toBeVisible();
});

test("composer mirror displays Apple emojis and keeps plain text native", async ({ page }) => {
  await setupMockedApp(page);
  await page.getByText(PEER.username, { exact: true }).first().click();

  const field = page.locator(".composer-field");
  const textarea = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(textarea).toBeVisible();

  await textarea.fill("Plain message");
  await expect(field).not.toHaveAttribute("data-has-emoji", "true");
  await expect(page.locator(".composer-emoji-mirror img.emoji")).toHaveCount(0);

  await textarea.fill("😄😄😄😄");
  await expect(field).toHaveAttribute("data-has-emoji", "true");
  const mirrorImgs = page.locator(".composer-emoji-mirror .composer-emoji-slot img.emoji");
  await expect(mirrorImgs).toHaveCount(4);
  const srcs = await mirrorImgs.evaluateAll((els) => els.map((el) => el.getAttribute("src") || ""));
  expect(srcs.every((s) => s.includes("emoji-datasource-apple@16.0.0/img/apple/64/1f604.png"))).toBe(true);

  await textarea.fill("");
  await expect(field).not.toHaveAttribute("data-has-emoji", "true");
});

test("outgoing emoji-only messages align flush right above timestamp", async ({ page }) => {
  await setupMockedApp(page);
  await page.getByText(PEER.username, { exact: true }).first().click();

  const emojiBlock = page.locator(".emoji-only-text.is-mine-emoji").first();
  await expect(emojiBlock).toBeVisible();
  await expect(emojiBlock.locator("img.emoji")).toHaveCount(4);

  const alignment = await emojiBlock.evaluate((el) => {
    const imgs = [...el.querySelectorAll("img.emoji")];
    const lastImgRight = imgs[imgs.length - 1].getBoundingClientRect().right;
    const row = el.closest(".bubble-text-row")!;
    const time = row.querySelector(".bubble-time")!;
    return {
      rowDir: getComputedStyle(row).flexDirection,
      rowAlign: getComputedStyle(row).alignItems,
      imgToTimeDelta: Math.abs(lastImgRight - time.getBoundingClientRect().right),
      timeBelow: time.getBoundingClientRect().top >= imgs[imgs.length - 1].getBoundingClientRect().bottom - 4,
    };
  });
  expect(alignment.rowDir).toBe("column");
  expect(alignment.rowAlign).toBe("flex-end");
  expect(alignment.imgToTimeDelta).toBeLessThanOrEqual(4);
  expect(alignment.timeBelow).toBe(true);
});

test("WhatsApp-style corner badges open Who reacted sheet and toggle reactions", async ({ page }) => {
  await setupMockedApp(page);
  await page.getByText(PEER.username, { exact: true }).first().click();

  // Single reaction badge hides redundant count "1".
  const singleCluster = page.locator(".reaction-cluster.is-single").first();
  await expect(singleCluster).toBeVisible();
  await expect(singleCluster.locator(".reaction-count")).toHaveCount(0);

  // Multi-emoji capsule shows count only where count > 1.
  const multiCluster = page.locator(".reaction-cluster.is-multi").first();
  await expect(multiCluster).toBeVisible();
  await expect(multiCluster.locator(".reaction-count")).toHaveText(["2"]);

  // Clicking the heart pill opens Who reacted sheet filtered to ❤️.
  await multiCluster.locator("button").nth(1).click();
  const sheet = page.getByRole("dialog", { name: "3 reactions" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("tab", { selected: true })).toContainText("1");
  await sheet.getByRole("tab", { name: /All/i }).click();
  await expect(sheet.getByText("Tap to remove")).toBeVisible();
  await sheet.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sheet).toBeHidden();

  // Clicking single reaction badge -> Tap to remove clears it and auto-closes sheet.
  await singleCluster.locator("button").click();
  const singleSheet = page.getByRole("dialog", { name: "1 reaction" });
  await expect(singleSheet).toBeVisible();
  await singleSheet.getByRole("button", { name: /Tap to remove/i }).click();
  await expect(singleSheet).toBeHidden();
  await expect(page.locator(".reaction-cluster.is-single")).toHaveCount(0);
});

test("optimistic reaction rolls back cleanly on server error", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await setupMockedApp(page, {
    reactHandler: async (route) => {
      await gate;
      await route.fulfill({ status: 500, json: { error: "Boom" } });
    },
  });
  await page.getByText(PEER.username, { exact: true }).first().click();

  // Open single reaction badge, tap to remove optimistically while server is paused.
  await page.locator(".reaction-cluster.is-single button").click();
  const singleSheet = page.getByRole("dialog", { name: "1 reaction" });
  await singleSheet.getByRole("button", { name: /Tap to remove/i }).click();
  await expect(page.locator(".reaction-cluster.is-single")).toHaveCount(0);

  // Release failure -> badge rolls back and notice renders.
  release();
  await expect(page.locator(".reaction-cluster.is-single")).toHaveCount(1);
  await expect(page.getByText(/Couldn’t update reaction/i)).toBeVisible();
});

test("desktop hover quick-react tray reacts immediately and stays inside viewport", async ({ page, isMobile }) => {
  test.skip(isMobile);
  await setupMockedApp(page);
  await page.getByText(PEER.username, { exact: true }).first().click();

  const targetRow = page.locator("#msg-607f1f77bcf86cd799439013");
  await targetRow.hover();
  await targetRow.getByRole("button", { name: "React", exact: true }).click();
  const tray = targetRow.locator(".hover-react-tray");
  await expect(tray).toBeVisible();

  const box = await tray.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width);

  await tray.getByRole("button", { name: "React ❤️" }).click();
  await expect(targetRow.locator(".reaction-cluster.is-single img.emoji")).toHaveAttribute("alt", "❤️");
});

test("light theme renders crisp white corner reaction badge", async ({ page }) => {
  await setupMockedApp(page);
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
  });
  await page.getByText(PEER.username, { exact: true }).first().click();
  const cluster = page.locator(".reaction-cluster.is-single").first();
  await expect(cluster).toBeVisible();
  await expect(cluster).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("profile modal supports viewing profile card and full-screen photo", async ({ page, isMobile }) => {
  await setupMockedApp(page);
  const profileBtn = isMobile
    ? page.getByTitle("Open Profile & Status", { exact: true })
    : page.getByRole("navigation", { name: "Activity Rail" }).getByRole("button", { name: "My Profile" });
  await profileBtn.click();

  const dialog = page.getByRole("dialog", { name: "Profile" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "View photo", exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Change photo", exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "View", exact: true }).click();
  await expect(dialog.getByText("How others see your profile")).toBeVisible();
  await expect(dialog.getByText("Testing emojis")).toBeVisible();

  await dialog.getByRole("button", { name: "View photo", exact: true }).click();
  const viewer = page.getByRole("dialog", { name: "Profile photo" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Download profile photo" })).toBeVisible();
  await viewer.getByRole("button", { name: "Close photo viewer" }).click();
  await expect(viewer).toBeHidden();

  await dialog.getByRole("button", { name: "Edit Profile", exact: true }).click();
  await expect(dialog.getByLabel("Display name")).toHaveValue("Rithwik");
});
