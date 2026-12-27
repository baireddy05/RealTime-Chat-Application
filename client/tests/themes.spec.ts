import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const ME = {
  _id: "507f1f77bcf86cd799439001",
  id: "507f1f77bcf86cd799439001",
  username: "Rithwik",
  email: "rithwik@example.com",
  profilePic: "",
  bio: "Testing vivid themes",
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

const UI_THEME_IDS = [
  "midnight",
  "daylight",
  "abyss",
  "ember",
  "paper",
  "royal",
  "crimson",
  "forest",
  "sakura",
  "mint",
];

async function setupMockedApp(page: Page) {
  const base = Date.now() - 5 * 60 * 1000;
  const messages = [
    {
      _id: "707f1f77bcf86cd799439001",
      senderId: PEER._id,
      receiverId: ME._id,
      text: "Incoming bubble contrast check",
      createdAt: new Date(base).toISOString(),
      reactions: [],
    },
    {
      _id: "707f1f77bcf86cd799439002",
      senderId: ME._id,
      receiverId: PEER._id,
      text: "Outgoing bubble contrast check",
      createdAt: new Date(base + 30000).toISOString(),
      reactions: [],
      readBy: [PEER._id],
    },
  ];
  await page.route("**/socket.io/**", (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p === "/api/auth/check") return route.fulfill({ json: ME });
    if (p === "/api/chat/sync-state") {
      return route.fulfill({
        json: {
          archivedChats: [],
          pinnedChats: [],
          chatThemes: {},
          chatPreferences: {},
          lastMessages: {
            [PEER._id]: { text: messages[1].text, createdAt: messages[1].createdAt, senderId: ME._id },
          },
        },
      });
    }
    if (p === "/api/chat/users" || p === "/api/friends") return route.fulfill({ json: [PEER] });
    if (p === `/api/chat/${PEER._id}`) return route.fulfill({ json: messages });
    if (p.endsWith("/read")) return route.fulfill({ json: { ok: true } });
    return route.fulfill({ json: [] });
  });
}

test("all 10 UI themes render cleanly with crisp tokens and no horizontal overflow", async ({ page }) => {
  await setupMockedApp(page);
  await page.goto("/");
  await expect(page.getByText(PEER.username, { exact: true }).first()).toBeVisible();
  await page.getByText(PEER.username, { exact: true }).first().click();
  await expect(page.getByRole("main").getByText("Outgoing bubble contrast check")).toBeVisible();

  for (const id of UI_THEME_IDS) {
    await page.evaluate((themeId) => {
      localStorage.setItem("pulse-ui-theme", themeId);
    }, id);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-ui-theme", id);

    const metrics = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        themeAction: style.getPropertyValue("--theme-action").trim(),
        mobileAction: style.getPropertyValue("--mobile-action").trim(),
      };
    });
    expect(metrics.overflowX, `overflow in theme ${id}`).toBeLessThanOrEqual(1);
    expect(metrics.themeAction, `--theme-action missing in ${id}`).toMatch(/^#[0-9a-f]{6}$/i);
    expect(metrics.mobileAction.length, `--mobile-action empty in ${id}`).toBeGreaterThan(0);
  }
});

test("OLED true black toggle persists and applies #000000 canvas on dark themes only", async ({ page, isMobile }) => {
  test.skip(isMobile);
  await setupMockedApp(page);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("__seeded_oled_test")) {
      localStorage.setItem("pulse-ui-theme", "abyss");
      localStorage.setItem("pulse-oled-mode", "false");
      sessionStorage.setItem("__seeded_oled_test", "1");
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings" }).first().click();

  const oledSwitch = page.getByRole("switch", { name: "OLED true black" });
  await expect(oledSwitch).toBeVisible();
  await expect(oledSwitch).toHaveAttribute("aria-checked", "false");
  await oledSwitch.click();
  await expect(oledSwitch).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveAttribute("data-oled", "");

  const bgMain = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--bg-main").trim()
  );
  expect(bgMain).toBe("#000000");

  // Reload confirms persistence
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-oled", "");

  // Light theme disables OLED without throwing
  await page.evaluate(() => localStorage.setItem("pulse-ui-theme", "daylight"));
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-oled", "");
});
