import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const ME = {
  _id: "507f1f77bcf86cd799439001",
  id: "507f1f77bcf86cd799439001",
  username: "Rithwik",
  email: "rithwik@example.com",
  profilePic: "",
  bio: "",
  status: "Coding",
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

const IMG_SVG =
  "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='120'><rect width='120' height='120' fill='%231d4ed8'/></svg>";

async function setupMockedApp(page: Page) {
  const base = Date.now() - 5 * 60 * 1000;
  const messages = [
    {
      _id: "807f1f77bcf86cd799439001",
      senderId: PEER._id,
      receiverId: ME._id,
      text: "Check https://example.com/docs",
      image: IMG_SVG,
      createdAt: new Date(base).toISOString(),
      reactions: [],
    },
    {
      _id: "807f1f77bcf86cd799439002",
      senderId: ME._id,
      receiverId: PEER._id,
      file: { name: "notes.pdf", size: 4096, url: "https://example.com/notes.pdf" },
      text: "",
      createdAt: new Date(base + 30000).toISOString(),
      reactions: [],
    },
    {
      _id: "807f1f77bcf86cd799439003",
      senderId: PEER._id,
      receiverId: ME._id,
      viewOnce: true,
      image: IMG_SVG,
      text: "",
      createdAt: new Date(base + 60000).toISOString(),
      reactions: [],
    },
  ];
  await page.route("**/socket.io/**", (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/auth/check") return route.fulfill({ json: ME });
    if (p === "/api/chat/sync-state") {
      return route.fulfill({
        json: { archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} },
      });
    }
    if (p === "/api/chat/users" || p === "/api/friends") return route.fulfill({ json: [PEER] });
    if (p === `/api/chat/${PEER._id}`) return route.fulfill({ json: messages });
    if (p.endsWith("/read")) return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: [] });
  });
}

test("SharedMediaDrawer excludes view-once media and lists docs and safe links", async ({ page }) => {
  await setupMockedApp(page);
  await page.goto("/");
  await page.getByText(PEER.username, { exact: true }).first().click();
  await page.getByRole("button", { name: "Thread details" }).click();
  await page.getByRole("button", { name: "Media, Docs & Links" }).click();

  const dialog = page.getByRole("dialog", { name: "Shared media, files, and links" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("tab", { name: /Media/i })).toContainText("1");
  await expect(dialog.getByRole("tab", { name: /Docs/i })).toContainText("1");
  await expect(dialog.getByRole("tab", { name: /Links/i })).toContainText("1");

  await dialog.getByRole("tab", { name: /Docs/i }).click();
  await expect(dialog.getByText("notes.pdf")).toBeVisible();
  await dialog.getByRole("tab", { name: /Links/i }).click();
  await expect(dialog.getByText("https://example.com/docs")).toBeVisible();
});

test("OfflineBanner displays offline warning and reconnected confirmation", async ({ page }) => {
  await setupMockedApp(page);
  await page.goto("/");
  await expect(page.getByText(PEER.username, { exact: true }).first()).toBeVisible();
  await expect(page.locator("[data-offline-banner]")).toHaveCount(0);

  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await expect(page.locator("[data-offline-banner]")).toContainText("You're offline");

  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.locator("[data-offline-banner]")).toContainText("Back online");
});

test("photo and document sends show inline upload progress immediately in chat", async ({ page }) => {
  let releaseImageUpload!: () => void;
  const imageUploadGate = new Promise<void>((resolve) => {
    releaseImageUpload = resolve;
  });
  let releaseDocUpload!: () => void;
  const docUploadGate = new Promise<void>((resolve) => {
    releaseDocUpload = resolve;
  });
  const remoteImg = "https://res.cloudinary.com/demo/image/upload/uploaded-sample.png";
  const png1x1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );

  await setupMockedApp(page);
  await page.route("**/api/upload/signature", (route) =>
    route.fulfill({ json: { apiKey: "k", timestamp: 1, signature: "s", cloudName: "demo" } })
  );
  await page.route("https://api.cloudinary.com/v1_1/demo/image/upload", async (route) => {
    await imageUploadGate;
    await route.fulfill({ json: { secure_url: remoteImg } });
  });
  await page.route("**/api/upload/document", async (route) => {
    await docUploadGate;
    await route.fulfill({ json: { url: "https://example.com/report.pdf", fileId: "doc-1" } });
  });
  await page.route(`**/api/chat/send/${PEER._id}`, async (route) => {
    const body = route.request().postDataJSON() || {};
    await route.fulfill({
      json: {
        _id: body.image ? "807f1f77bcf86cd799439091" : "807f1f77bcf86cd799439092",
        senderId: { _id: ME._id, username: ME.username },
        receiverId: PEER._id,
        text: body.text || "",
        image: body.image || null,
        file: body.file || null,
        clientMessageId: body.clientMessageId,
        createdAt: new Date().toISOString(),
        reactions: [],
      },
    });
  });

  await page.goto("/");
  await page.getByText(PEER.username, { exact: true }).first().click();

  // 1. Photo upload shows immediate in-chat overlay while composer clears
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: "snap.png",
    mimeType: "image/png",
    buffer: png1x1,
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.locator('[role="status"]').filter({ hasText: /Preparing|Sending|%/ }).first()).toBeVisible();
  releaseImageUpload();
  await expect(page.locator(`img[src="${remoteImg}"]`)).toBeVisible();

  // 2. Document upload shows immediate in-chat uploading subtitle until confirmed
  await page.locator('input[type="file"][accept*=".pdf"]').setInputFiles({
    name: "report.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(page.getByText("report.pdf")).toBeVisible();
  await expect(page.getByText(/Uploading/)).toBeVisible();
  releaseDocUpload();
  await expect(page.getByText(/Uploading/)).toHaveCount(0);
  await expect(page.getByText("report.pdf", { exact: true })).toBeVisible();
});
