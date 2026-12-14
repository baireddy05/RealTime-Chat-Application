import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test("a newer UI release announced mid-download is queued for restart", async ({ page }) => {
  // Load the real updater without mounting the app or registering startup timers.
  await page.route("**/update-test", route => route.fulfill({ contentType: "text/html", body: "<html></html>" }));
  await page.route("**/@capgo_capacitor-updater.js*", route => route.fulfill({
    contentType: "application/javascript",
    body: `
      export const CapacitorUpdater = {
        async current() { return { bundle: { id: "builtin" } }; },
        async getNextBundle() { return null; },
        async list() { return { bundles: [] }; },
        async addListener() { return { remove() {} }; },
        async download({version}) {
          if (version === "2.4.8.1") {
            window.started();
            await window.pending;
          }
          return { id: "id-" + version, version };
        },
        async next() {},
      };
    `,
  }));
  await page.goto("/update-test");
  const ready = await page.evaluate(async () => {
    const updater = await import("/src/lib/appUpdater.js");
    window.Capacitor.isNativePlatform = () => true;
    let resume!: () => void;
    const started = new Promise<void>(resolve => { window.started = resolve; });
    window.pending = new Promise<void>(resolve => { resume = resolve; });
    const announce = (version: string) => updater.handleServerUpdateAnnouncement({
      web: { version, bundleUrl: "https://example.org/" + version + ".zip", sha256: "a".repeat(64) },
    });
    const first = announce("2.4.8.1");
    await started;
    const second = announce("2.4.8.2");
    // Give the second manifest a chance to read the installed version.
    await new Promise(resolve => setTimeout(resolve, 0));
    resume();
    await Promise.all([first, second]);
    return updater.useAppUpdateStore.getState().otaReadyBundle?.version;
  });
  expect(ready).toBe("2.4.8.2");
});
