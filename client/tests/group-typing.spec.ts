import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("group typing indicator keeps status label and dots unclipped on mobile and desktop", async ({ page }) => {
  await page.route("**/socket.io/**", (r) => r.abort());
  await page.route("**/api/**", async (r) => {
    const p = new URL(r.request().url()).pathname;
    if (p === "/api/auth/check") return r.fulfill({ json: { _id: "u1", username: "rithwik", email: "r@x.com", token: "t" } });
    if (p === "/api/updates/manifest") return r.fulfill({ json: { web: null, apk: null } });
    if (p === "/api/chat/sync-state") return r.fulfill({ json: { archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} } });
    if (p === "/api/chat/rooms") {
      return r.fulfill({
        json: [
          {
            _id: "6b33b9ec71443cdf44443311",
            name: "Test Group",
            members: [
              { _id: "u1", username: "rithwik" },
              { _id: "u2", username: "VigneshwarChilukuri" },
            ],
            admins: ["u1"],
            createdBy: "u1",
          },
        ],
      });
    }
    if (p === "/api/chat/users" || p === "/api/friends") return r.fulfill({ json: [{ _id: "u2", username: "VigneshwarChilukuri" }] });
    if (p === "/api/push/config") return r.fulfill({ json: { vapidPublicKey: null } });
    if (p === "/api/keys/device") return r.fulfill({ status: 201, json: {} });
    return r.fulfill({ json: [] });
  });

  await page.goto("/");
  await page.getByText("Test Group").first().click();
  await expect(page.locator(".thread-head")).toBeVisible();

  await page.evaluate(async () => {
    // @ts-expect-error runtime Vite module path
    const { useChatStore } = await import("/src/store/useChatStore.js");
    useChatStore.setState({ typingUsers: { "6b33b9ec71443cdf44443311": ["VigneshwarChilukuri"] } });
  });

  const status = page.locator(".thread-status");
  await expect(status).toContainText("is typing");
  const layout = await page.evaluate(() => {
    const el = document.querySelector(".thread-status");
    const dots = [...document.querySelectorAll(".thread-status .animate-typing-dot-1, .thread-status .animate-typing-dot-2, .thread-status .animate-typing-dot-3")];
    const sr = el?.getBoundingClientRect();
    return {
      overflow: el ? getComputedStyle(el).overflowX : "",
      dotCount: dots.length,
      dotsClipped: dots.some((d) => d.getBoundingClientRect().right > (sr?.right || 0) + 1),
      allAnimating: dots.every((d) => getComputedStyle(d).animationName === "typingDotWave"),
    };
  });
  expect(layout.overflow).toBe("visible");
  expect(layout.dotCount).toBe(3);
  expect(layout.dotsClipped).toBe(false);
  expect(layout.allAnimating).toBe(true);
});
