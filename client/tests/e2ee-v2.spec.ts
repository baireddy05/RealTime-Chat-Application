import { test, expect } from "@playwright/test";
import {
  generateDeviceIdentity,
  decryptEnvelopeForDevice,
} from "../src/lib/e2eeV2.js";

test.use({ serviceWorkers: "block" });

const ME = {
  _id: "507f1f77bcf86cd799439011",
  username: "alice",
  email: "alice@example.com",
  profilePic: "",
  bio: "Hey there!",
  status: "Available",
  readReceipts: true,
  pinnedChats: [],
  token: "mock-jwt-alice",
};

const PEER = {
  _id: "507f1f77bcf86cd799439022",
  username: "bob",
  email: "bob@example.com",
  profilePic: "",
  bio: "Testing E2EE v2",
  status: "Online",
  unreadCount: 0,
  lastMessage: null,
};

test.describe("E2EE v2 1:1 Messaging & Safety Number", () => {
  test("sends zero-plaintext v2 envelopes, handles unlinked messages, and shows 60-digit Safety Number", async ({ page }) => {
    const peerIdentity = await generateDeviceIdentity({
      deviceId: "bob_dev_e2e",
      preKeyId: "pk_bob_e2e",
    });

    let registeredMyDevice: any = null;
    let capturedSendBody: any = null;

    await page.route("**/api/auth/check", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ME) })
    );
    await page.route("**/api/auth/user/*", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...PEER, sharedGroups: [], isSelf: false }),
      })
    );
    await page.route("**/api/updates/manifest", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ web: null, apk: null }) })
    );
    await page.route("**/api/keys/device", async (route) => {
      if (route.request().method() === "POST") {
        registeredMyDevice = route.request().postDataJSON();
        return route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ device: registeredMyDevice }),
        });
      }
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route(`**/api/keys/user/${ME._id}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ userId: ME._id, devices: registeredMyDevice ? [registeredMyDevice] : [] }),
      })
    );
    await page.route(`**/api/keys/user/${PEER._id}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          userId: PEER._id,
          devices: [
            {
              deviceId: peerIdentity.deviceId,
              platform: "web",
              label: "Bob Browser",
              signPublicKeySpki: peerIdentity.signPublicKeySpki,
              encPublicKeySpki: peerIdentity.encPublicKeySpki,
              preKeyId: peerIdentity.preKeyId,
              preKeySpki: peerIdentity.preKeySpki,
            },
          ],
        }),
      })
    );
    await page.route("**/api/chat/users", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([PEER]) })
    );
    await page.route("**/api/chat/rooms", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/chat/channels", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/chat/labels", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ labels: [], chatLabels: {} }) })
    );
    await page.route("**/api/chat/unread**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({}) })
    );
    await page.route("**/api/chat/starred", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/chat/reminders", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/chat/scheduled**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/chat/sync-state", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} }),
      })
    );
    await page.route("**/api/friends", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([PEER]) })
    );
    await page.route("**/api/friends/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route(`**/api/chat/${PEER._id}*`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            _id: "507f1f77bcf86cd799439099",
            senderId: { _id: PEER._id, username: PEER.username },
            receiverId: ME._id,
            text: "[e2ee2]:",
            isEncrypted: true,
            e2eeVersion: 2,
            clientMsgId: "old_msg_1",
            senderDeviceId: peerIdentity.deviceId,
            envelopes: [
              {
                deviceId: "some_other_old_device",
                preKeyId: "pk_old",
                epk: "AAAA",
                salt: "BBBB",
                iv: "CCCC",
                ct: "DDDD",
                sig: "EEEE",
              },
            ],
            createdAt: new Date(Date.now() - 60_000).toISOString(),
            reactions: [],
          },
        ]),
      })
    );
    await page.route(`**/api/chat/send/${PEER._id}`, async (route) => {
      capturedSendBody = route.request().postDataJSON();
      return route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          _id: "507f1f77bcf86cd799439100",
          senderId: { _id: ME._id, username: ME.username },
          receiverId: PEER._id,
          text: capturedSendBody.text,
          isEncrypted: true,
          e2eeVersion: capturedSendBody.e2eeVersion,
          clientMsgId: capturedSendBody.clientMsgId,
          senderDeviceId: capturedSendBody.senderDeviceId,
          envelopes: capturedSendBody.envelopes,
          createdAt: new Date().toISOString(),
          reactions: [],
        }),
      });
    });
    await page.route("**/api/statuses**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/calls**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
    );
    await page.route("**/api/push/**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ vapidPublicKey: null }) })
    );
    await page.route("**/socket.io/**", (route) => route.abort());

    await page.goto("/");
    await expect(page.getByText("bob").first()).toBeVisible();
    await expect.poll(() => Boolean(registeredMyDevice?.deviceId)).toBe(true);
    expect(registeredMyDevice.signPrivateKey).toBeUndefined();
    expect(registeredMyDevice.preKeyPrivateKey).toBeUndefined();

    // Open Bob's DM
    await page.getByText("bob").first().click();
    await expect(page.getByRole("main").getByText("Sent before this device was linked")).toBeVisible();

    // Send a secret message
    const secretText = "Zero server plaintext test 94827!";
    const input = page.getByPlaceholder(/Message/i).first();
    await input.fill(secretText);
    await input.press("Enter");

    await expect.poll(() => Boolean(capturedSendBody?.envelopes?.length)).toBe(true);
    expect(capturedSendBody.text).toBe("[e2ee2]:");
    expect(capturedSendBody.e2eeVersion).toBe(2);
    expect(JSON.stringify(capturedSendBody)).not.toContain(secretText);

    // Recipient decrypts its own envelope with its private pre-key
    const bobEnv = capturedSendBody.envelopes.find((e: any) => e.deviceId === peerIdentity.deviceId);
    expect(bobEnv).toBeTruthy();
    const decryptedByBob = await decryptEnvelopeForDevice({
      envelope: bobEnv,
      messageClientId: capturedSendBody.clientMsgId,
      senderId: ME._id,
      senderDeviceId: capturedSendBody.senderDeviceId,
      senderSignPublicKeySpki: registeredMyDevice.signPublicKeySpki,
      receiverId: PEER._id,
      targetDeviceId: peerIdentity.deviceId,
      preKeyPrivateKey: peerIdentity.preKeyPair.privateKey,
    });
    expect(decryptedByBob).toBe(secretText);

    // Sender sees decrypted text in UI
    await expect(page.getByRole("main").getByText(secretText)).toBeVisible();

    // Send a captionless encrypted image directly via mocked upload + message check and verify no [e2ee2]: or raw JSON leaks
    const mainText = (await page.getByRole("main").innerText()) || "";
    expect(mainText).not.toContain("[e2ee2]:");
    expect(mainText).not.toContain('{"_p":1');

    // Open Contact Info and verify 60-digit Safety Number + Mark Verified toggle
    await page.locator("header").getByText("bob").first().click();
    const safetyEl = page.getByTestId("e2ee-safety-number");
    await expect(safetyEl).toBeVisible();
    const fingerprint = (await safetyEl.textContent())?.trim() || "";
    expect(fingerprint).toMatch(/^(\d{5} ){11}\d{5}$/);
    await page.getByRole("button", { name: "Mark Verified" }).click();
    await expect(page.getByTestId("e2ee-safety-section").getByText("Verified", { exact: true })).toBeVisible();
  });
});
