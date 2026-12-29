import { test, expect } from "@playwright/test";
import {
  generateDeviceIdentity,
  generateSenderKey,
  encryptEnvelopeForDevice,
  decryptEnvelopeForDevice,
  encryptGroupPayload,
  decryptGroupPayload,
} from "../src/lib/e2eeV2.js";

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
  let distCalls = 0;
  const capturedGroupMsgs: any[] = [];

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
      distCalls += 1;
      capturedDist = req.postDataJSON();
      return route.fulfill({ status: 201, json: { success: true, keyEpoch: 1, count: capturedDist.bundles.length } });
    }
    if (p === `/api/chat/${ROOM._id}`) return route.fulfill({ json: [] });
    if (p === "/api/chat/send" && req.method() === "POST") {
      const payload = req.postDataJSON();
      capturedGroupMsgs.push(payload);
      return route.fulfill({
        status: 201,
        json: {
          _id: `707f1f77bcf86cd79943907${capturedGroupMsgs.length}`,
          senderId: { _id: ME._id, username: ME.username },
          roomId: ROOM._id,
          ...payload,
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

  await expect.poll(() => capturedGroupMsgs.length).toBe(1);
  const capturedGroupMsg = capturedGroupMsgs[0];
  expect(capturedGroupMsg.text).toBe("[e2ee2g]:");
  expect(capturedGroupMsg.e2eeVersion).toBe(2);
  expect(JSON.stringify(capturedGroupMsg)).not.toContain(groupSecret);
  expect(distCalls).toBe(1);
  expect(capturedDist?.bundles?.length).toBeGreaterThanOrEqual(1);

  // Second send in same epoch must reuse the Sender Key without re-distributing
  const groupSecret2 = "Follow-up secret 99412!";
  await input.fill(groupSecret2);
  await input.press("Enter");
  await expect.poll(() => capturedGroupMsgs.length).toBe(2);
  expect(distCalls).toBe(1);

  // Bob decrypts Alice's distributed Sender Key, then decrypts both group messages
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
  for (const [msg, expected] of [
    [capturedGroupMsgs[0], groupSecret],
    [capturedGroupMsgs[1], groupSecret2],
  ] as const) {
    const plain = await decryptGroupPayload({
      groupEnvelope: msg.groupEnvelope,
      senderKeyB64u,
      messageClientId: msg.clientMsgId,
      roomId: ROOM._id,
      keyEpoch: 1,
      senderId: ME._id,
      senderDeviceId: msg.senderDeviceId,
      senderSignPublicKeySpki: myReg.signPublicKeySpki,
    });
    expect(plain).toBe(expected);
  }
  await expect(page.getByRole("main").getByText(groupSecret)).toBeVisible();
  await expect(page.getByRole("main").getByText(groupSecret2)).toBeVisible();
});

test("group Sender Key self-heals stale cached key from server bundle", async ({ page }) => {
  const bobId = await generateDeviceIdentity({ deviceId: "bob_heal_dev", preKeyId: "pk_heal" });
  const staleSk = generateSenderKey();
  const freshSk = generateSenderKey();
  const msgClientId = "cli_heal_msg_1";
  const secretText = "Recovered after Sender Key refresh 4815!";
  const groupEnvelope = await encryptGroupPayload({
    plaintext: secretText,
    senderKeyB64u: freshSk,
    messageClientId: msgClientId,
    roomId: ROOM._id,
    keyEpoch: 1,
    senderId: BOB._id,
    senderDeviceId: bobId.deviceId,
    senderSignPrivateKey: bobId.signKeyPair.privateKey,
  });

  let myReg: any = null;
  let meFetchCalls = 0;

  await page.route("**/socket.io/**", (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === "/api/auth/check") return route.fulfill({ json: ME });
    if (p === "/api/updates/manifest") return route.fulfill({ json: { web: null, apk: null } });
    if (p === "/api/chat/sync-state") return route.fulfill({ json: { archivedChats: [], pinnedChats: [], chatThemes: {}, chatPreferences: {}, lastMessages: {} } });
    if (p === "/api/chat/users" || p === "/api/friends") return route.fulfill({ json: [BOB] });
    if (p === `/api/keys/user/${BOB._id}`) {
      return route.fulfill({
        json: {
          userId: BOB._id,
          devices: [
            {
              deviceId: bobId.deviceId,
              platform: "android",
              signPublicKeySpki: bobId.signPublicKeySpki,
              encPublicKeySpki: bobId.encPublicKeySpki,
              preKeyId: bobId.preKeyId,
              preKeySpki: bobId.preKeySpki,
            },
          ],
        },
      });
    }
    if (p === "/api/chat/rooms") return route.fulfill({ json: [ROOM] });
    if (p === "/api/chat/channels" || p === "/api/statuses" || p === "/api/calls" || p === "/api/chat/starred" || p === "/api/chat/reminders" || p === "/api/chat/scheduled" || p === "/api/chat/labels") {
      return route.fulfill({ json: [] });
    }
    if (p === "/api/push/config") return route.fulfill({ json: { vapidPublicKey: null } });
    if (p === "/api/keys/device" && req.method() === "POST") {
      myReg = req.postDataJSON();
      return route.fulfill({ status: 201, json: { device: myReg } });
    }
    if (p === `/api/keys/group/${ROOM._id}/me`) {
      meFetchCalls += 1;
      const env = await encryptEnvelopeForDevice({
        plaintext: freshSk,
        messageClientId: `sk_${ROOM._id}_1_${bobId.deviceId}`,
        senderId: BOB._id,
        senderDeviceId: bobId.deviceId,
        senderSignPrivateKey: bobId.signKeyPair.privateKey,
        receiverId: ME._id,
        recipientDevice: myReg,
      });
      return route.fulfill({
        json: {
          bundles: [
            {
              roomId: ROOM._id,
              keyEpoch: 1,
              senderId: BOB._id,
              senderDeviceId: bobId.deviceId,
              senderSignPublicKeySpki: bobId.signPublicKeySpki,
              envelope: env,
            },
          ],
        },
      });
    }
    if (p === `/api/chat/${ROOM._id}`) {
      return route.fulfill({
        json: [
          {
            _id: "707f1f77bcf86cd799439099",
            senderId: { _id: BOB._id, username: BOB.username },
            roomId: ROOM._id,
            text: "[e2ee2g]:",
            isEncrypted: true,
            e2eeVersion: 2,
            keyEpoch: 1,
            clientMsgId: msgClientId,
            senderDeviceId: bobId.deviceId,
            groupEnvelope,
            createdAt: new Date().toISOString(),
            reactions: [],
          },
        ],
      });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto("/");
  await expect.poll(() => Boolean(myReg?.deviceId)).toBe(true);

  // Seed a stale Sender Key for Bob's device in Alice's IndexedDB before opening the room
  const storageKey = `${ROOM._id}:1:${BOB._id}:${bobId.deviceId}`;
  await page.evaluate(
    async ({ key, val }) => {
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("pulse-e2ee-v2", 2);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction("senderKeys", "readwrite");
          tx.objectStore("senderKeys").put({ senderKeyB64u: val, createdAt: Date.now() }, key);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    },
    { key: storageKey, val: staleSk }
  );

  await page.getByText("Secret Squad").first().click();

  await expect(page.getByRole("main").getByText(secretText)).toBeVisible();
  expect(meFetchCalls).toBe(1);

  const persisted = await page.evaluate(async (key) => {
    return await new Promise<string | null>((resolve, reject) => {
      const req = indexedDB.open("pulse-e2ee-v2", 2);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction("senderKeys", "readonly");
        const getReq = tx.objectStore("senderKeys").get(key);
        getReq.onsuccess = () => {
          db.close();
          resolve(getReq.result?.senderKeyB64u || null);
        };
        getReq.onerror = () => reject(getReq.error);
      };
      req.onerror = () => reject(req.error);
    });
  }, storageKey);
  expect(persisted).toBe(freshSk);
});
