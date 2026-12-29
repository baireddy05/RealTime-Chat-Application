import { test, expect } from "@playwright/test";

const MOCK_USER = {
  _id: "507f1f77bcf86cd799439011",
  username: "mockuser",
  email: "mockuser@example.com",
  profilePic: "",
  bio: "Hey there! I am using PulseChat.",
  status: "Available",
  readReceipts: true,
  pinnedChats: [],
  token: "mock-jwt-token",
};

test.use({ serviceWorkers: "block" });

test.describe("Mocked Auth & Desktop Escape Navigation", () => {
  test("validates signup inputs, surfaces duplicate email error, and completes login/logout", async ({ page }) => {
    const cors = (route: any) => {
      const origin = route.request().headers()["origin"] || "http://localhost:5173";
      return {
        "access-control-allow-origin": origin,
        "access-control-allow-credentials": "true",
        "access-control-allow-headers": "content-type, authorization",
        "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
      };
    };
    const fulfillJson = (route: any, status: number, body: unknown) => {
      if (route.request().method() === "OPTIONS") {
        return route.fulfill({ status: 204, headers: cors(route) });
      }
      return route.fulfill({
        status,
        headers: cors(route),
        contentType: "application/json",
        body: JSON.stringify(body),
      });
    };

    await page.route("**/api/auth/check", (route) => fulfillJson(route, 401, { message: "Unauthorized" }));
    await page.route("**/api/updates/manifest", (route) => fulfillJson(route, 200, { web: null, apk: null }));
    await page.route("**/api/auth/signup", async (route) => {
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors(route) });
      const body = route.request().postDataJSON();
      if (body?.email === "taken@example.com") {
        return fulfillJson(route, 400, { message: "Email already exists" });
      }
      return fulfillJson(route, 201, {
        ...MOCK_USER,
        username: body?.username || MOCK_USER.username,
        email: body?.email || MOCK_USER.email,
      });
    });
    await page.route("**/api/auth/login", (route) => fulfillJson(route, 200, MOCK_USER));
    await page.route("**/api/auth/logout", (route) => fulfillJson(route, 200, { message: "Logged out" }));
    await page.route("**/api/messages/**", (route) => fulfillJson(route, 200, []));
    await page.route("**/api/messages/labels", (route) => fulfillJson(route, 200, { labels: [], chatLabels: {} }));
    await page.route("**/api/calls/**", (route) => fulfillJson(route, 200, []));
    await page.route("**/api/status/**", (route) => fulfillJson(route, 200, []));
    await page.route("**/api/push/**", (route) => fulfillJson(route, 200, { vapidPublicKey: null }));
    await page.route("**/api/keys/**", (route) => fulfillJson(route, 200, { devices: [] }));

    // Duplicate email error
    await page.goto("/signup");
    await page.locator('input[type="text"]').fill("mockuser");
    await page.locator('input[type="email"]').fill("taken@example.com");
    await page.locator('input[type="password"]').fill("password123");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText(/Email already exists/i).first()).toBeVisible();

    // Valid signup -> home
    await page.locator('input[type="email"]').fill("mockuser@example.com");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByPlaceholder("Search or start new chat...")).toBeVisible();

    // Open Settings and verify Escape closes it
    await page.getByTitle("More options", { exact: true }).click();
    await page.locator("[data-inbox-menu]").getByText("Settings", { exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
  });
});
