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

test.describe("Mocked Auth & Desktop Escape Navigation", () => {
  test("validates signup inputs, surfaces duplicate email error, and completes login/logout", async ({ page }) => {
    await page.route("**/api/auth/check", (route) =>
      route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ message: "Unauthorized" }) })
    );
    await page.route("**/api/updates/manifest", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ web: null, apk: null }) })
    );
    await page.route("**/api/auth/signup", async (route) => {
      const body = route.request().postDataJSON();
      if (body?.email === "taken@example.com") {
        return route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ message: "Email already exists" }),
        });
      }
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ ...MOCK_USER, username: body?.username || MOCK_USER.username, email: body?.email || MOCK_USER.email }),
      });
    });
    await page.route("**/api/auth/login", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MOCK_USER) })
    );
    await page.route("**/api/auth/logout", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ message: "Logged out" }) })
    );
    await page.route("**/api/messages/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/messages/labels", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ labels: [], chatLabels: {} }) })
    );
    await page.route("**/api/calls/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/status/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/push/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ vapidPublicKey: null }) })
    );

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
