import { test, expect } from "@playwright/test";
import { generateDeviceIdentity, decryptEnvelopeForDevice, decryptGroupPayload } from "../src/lib/e2eeV2.js";

test.use({ serviceWorkers: "block" });

const ME = {
  _id: "507f1f77bcf86cd799439011",
  username: "alice",
  email: "alice@example.com",
  profilePic: "",
  bio: "",
  status: "Available",
  readReceipts: true,
  pinnedChats: [],
  token: "mock-jwt-alice",
};

const BOB = {
  _id: "507f1f77bcf86cd799439022",
  username: "bob",
  email: "bob@example.com",
  profilePic: "",
  bio: "",
  status: "Online",
};

const ROOM = {
  _id: "607f1f77bcf86cd799439055",
  name: "Secret Squad",
  members: [ME, BOB],
  admins: [ME._id],
  createdBy: ME._id,
  isChannel: false,
  keyEpoch: 1,
};

test("group Sender Key E2EE v2g distributes keys and sends zero-plaintext envelopes", async ({ page }) => {
  const bobId = await generateDeviceIdentity({ deviceId: "bob_g_dev", preKeyId: "pk_bg" });
  let myReg: any = null;
  let capturedDist: any = null;
  let capturedGroupMsg: any = null;

  await page.route("**/socket.io/**", (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === "/api/auth/check") return route.fulfill({ json: ME });
    if (p === "/api/updates/manifest") return route.fulfill({ json: { web: null, apk: null } });
    if (p === "/api/chat/sync-state") return route.fulfill({ json: { archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} } });
    if (p === "/api/chat/users" || p === "/api/friends") return route.fulfill({ json: [BOB] });
    if (p === "/api/chat/rooms") return route.fulfill({ json: [ROOM] });
    if (p === "/api/chat/channels" || p === "/api/statuses" || p === "/api/calls" || p === "/api/chat/starred" || p === "/api/chat/reminders" || p === "/api/chat/scheduled") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/chat/labels") return route.fulfill({ json: [] });
    if (p === "/api/push/config") return route.fulfill({ json: { vapidPublicKey: null } });
    if (p === "/api/keys/device" && req.method() === "POST") {
      myReg = req.postDataJSON();
      return route.fulfill({ status: 201, json: { device: myReg } });
    }
    if (p === `/api/keys/group/${ROOM._id}/members`) {
      return route.fulfill({
        json: {
          roomId: ROOM._id,
          keyEpoch: 1,
          isChannel: false,
          members: [
            { userId: ME._id, devices: myReg ? [myReg] : [] },
            {
              userId: BOB._id,
              devices: [
                {
                  deviceId: bobId.deviceId,
                  platform: "web",
                  signPublicKeySpki: bobId.signPublicKeySpki,
                  encPublicKeySpki: bobId.encPublicKeySpki,
                  preKeyId: bobId.preKeyId,
                  preKeySpki: bobId.preKeySpki,
                },
              ],
            },
          ],
        },
      });
    }
    if (p === `/api/keys/group/${ROOM._id}/distribute` && req.method() === "POST") {
      capturedDist = req.postDataJSON();
      return route.fulfill({ status: 201, json: { success: true, keyEpoch: 1, count: capturedDist.bundles.length } });
    }
    if (p === `/api/chat/${ROOM._id}`) return route.fulfill({ json: [] });
    if (p === "/api/chat/send" && req.method() === "POST") {
      capturedGroupMsg = req.postDataJSON();
      return route.fulfill({
        status: 201,
        json: {
          _id: "707f1f77bcf86cd799439077",
          senderId: { _id: ME._id, username: ME.username },
          roomId: ROOM._id,
          ...capturedGroupMsg,
          createdAt: new Date().toISOString(),
          reactions: [],
        },
      });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  await expect.poll(() => Boolean(myReg?.deviceId)).toBe(true);
  await page.getByText("Secret Squad").first().click();

  const groupSecret = "Group zero-plaintext check 77219!";
  const input = page.getByPlaceholder(/Message/i).first();
  await input.fill(groupSecret);
  await input.press("Enter");

  await expect.poll(() => Boolean(capturedGroupMsg?.groupEnvelope)).toBe(true);
  expect(capturedGroupMsg.text).toBe("[e2ee2g]:");
  expect(capturedGroupMsg.e2eeVersion).toBe(2);
  expect(JSON.stringify(capturedGroupMsg)).not.toContain(groupSecret);
  expect(capturedDist?.bundles?.length).toBeGreaterThanOrEqual(1);

  // Bob decrypts Alice's distributed Sender Key, then decrypts the group message
  const bobBundle = capturedDist.bundles.find((b: any) => b.recipientDeviceId === bobId.deviceId);
  expect(bobBundle).toBeTruthy();
  const senderKeyB64u = await decryptEnvelopeForDevice({
    envelope: bobBundle.envelope,
    messageClientId: `sk_${ROOM._id}_1_${capturedDist.senderDeviceId}`,
    senderId: ME._id,
    senderDeviceId: capturedDist.senderDeviceId,
    senderSignPublicKeySpki: myReg.signPublicKeySpki,
    receiverId: BOB._id,
    targetDeviceId: bobId.deviceId,
    preKeyPrivateKey: bobId.preKeyPair.privateKey,
  });
  const plain = await decryptGroupPayload({
    groupEnvelope: capturedGroupMsg.groupEnvelope,
    senderKeyB64u,
    messageClientId: capturedGroupMsg.clientMsgId,
    roomId: ROOM._id,
    keyEpoch: 1,
    senderId: ME._id,
    senderDeviceId: capturedGroupMsg.senderDeviceId,
    senderSignPublicKeySpki: myReg.signPublicKeySpki,
  });
  expect(plain).toBe(groupSecret);
  await expect(page.getByRole("main").getByText(groupSecret)).toBeVisible();
});
