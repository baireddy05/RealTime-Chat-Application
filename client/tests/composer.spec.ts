import { expect, test, type Page, type Route } from "@playwright/test";
import { signupUser } from "./helpers";

test.use({ serviceWorkers: "block" });

const field = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const send = (page: Page) => page.getByRole("button", { name: "Send message", exact: true });

async function switchChat(page: Page) {
  await page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    useChatStore.getState().setSelectedChat({ id: "aaaaaaaaaaaaaaaaaaaaa501", type: "user", name: "Ava" });
  });
  await expect(field(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await signupUser(page);
  await page.getByText("Saved Messages", { exact: true }).first().click();
  await expect(field(page)).toBeVisible();
});

test("an upload stays addressed to the conversation where Send was pressed", async ({ page }) => {
  const original = await page.evaluate(async () =>
    (await import("/src/store/useChatStore.js")).useChatStore.getState().selectedChat.id);
  let pause!: (route: Route) => void;
  const upload = new Promise<Route>(resolve => { pause = resolve; });
  await page.route("**/api/upload/document", pause);
  await page.route("**/api/chat/send/*", route => route.fulfill({ json: {
    _id: "bbbbbbbbbbbbbbbbbbbbbbbb", senderId: original, receiverId: original,
    createdAt: new Date().toISOString(), ...route.request().postDataJSON(),
  }}));
  await page.locator('input[type=file][accept*=".pdf"]').setInputFiles({
    name: "private.txt", mimeType: "text/plain", buffer: Buffer.from("private note"),
  });
  await expect(page.getByText("private.txt")).toBeVisible();
  await send(page).click();
  const route = await upload;
  await switchChat(page);
  await field(page).fill("new conversation");
  const request = page.waitForResponse("**/api/chat/send/*");
  await route.fulfill({ json: { url: "https://example.org/private.txt" } });
  expect(new URL((await request).url()).pathname).toBe("/api/chat/send/" + original);
  await expect(field(page)).toHaveValue("new conversation");
  await expect(page.locator("main").getByText("private.txt", { exact: true })).toHaveCount(0);
});

test("an unsuccessful send restores the text for retry", async ({ page }) => {
  await page.route("**/api/chat/send/*", route => route.fulfill({ status: 503, json: { message: "Offline" } }));
  await field(page).fill("Keep my draft");
  const response = page.waitForResponse("**/api/chat/send/*");
  await send(page).click();
  await response;
  await expect(field(page)).toHaveValue("Keep my draft", { timeout: 4000 });
});

test("a slow send does not block the next conversation", async ({ page }) => {
  let pause!: (route: Route) => void;
  const pending = new Promise<Route>(resolve => { pause = resolve; });
  await page.route("**/api/chat/send/*", pause);
  await field(page).fill("First chat");
  await send(page).click();
  const request = await pending;
  await switchChat(page);
  await field(page).fill("Second chat");
  await expect(send(page)).toBeEnabled({ timeout: 3000 });
  await request.fulfill({ status: 503, json: { message: "Offline" } });
  await expect.poll(() => page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    const { useAuthStore } = await import("/src/store/useAuthStore.js");
    return useChatStore.getState().drafts[useAuthStore.getState().authUser._id];
  }), { timeout: 3000 }).toBe("First chat");
  await expect(field(page)).toHaveValue("Second chat");
});

test("a delayed recording permission cannot leave a microphone open after switching chats", async ({ page }) => {
  await page.evaluate(() => {
    let grant!: () => void;
    const permission = new Promise<void>(resolve => { grant = resolve; });
    const track = { stopped: false, stop() { this.stopped = true; } };
    Object.assign(window, { grant, track });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
      getUserMedia: async () => {
        await permission;
        return { getTracks: () => [track] };
      },
    }});
  });
  await page.getByRole("button", { name: "Record Audio Note" }).click();
  await switchChat(page);
  await page.evaluate(() => (window as any).grant());
  await expect.poll(() => page.evaluate(() => (window as any).track.stopped), { timeout: 3000 }).toBe(true);
});

test("a live confirmation prevents a duplicate retry when the HTTP response is lost", async ({ page }) => {
  await expect.poll(() => page.evaluate(async () =>
    (await import("/src/store/useAuthStore.js")).useAuthStore.getState().socket?.connected)).toBe(true);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/chat/send/*", async route => {
    const result = await route.fetch();
    expect(result.status()).toBe(201);
    await gate;
    await route.abort("failed");
  });
  await field(page).fill("Already delivered");
  await send(page).click();
  await expect.poll(() => page.evaluate(async () => {
    const { useChatStore } = await import("/src/store/useChatStore.js");
    return useChatStore.getState().messages.some(m =>
      !m.isOptimistic && m.tempId && m.decryptedText === "Already delivered");
  })).toBe(true);
  release();
  await expect.poll(() => page.evaluate(async () => {
    const { useChatStore, isSendingToSelectedChat } = await import("/src/store/useChatStore.js");
    return isSendingToSelectedChat(useChatStore.getState());
  })).toBe(false);
  await expect(field(page)).toHaveValue("", { timeout: 2500 });
  await expect(page.getByTitle("Double-click to reply").filter({ hasText: "Already delivered" })).toHaveCount(1);
});
