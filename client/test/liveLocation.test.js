import test from "node:test";
import assert from "node:assert/strict";
import { watchLiveLocation } from "../src/lib/liveLocation.js";
import { getMapView, validPoint } from "../src/utils/location.js";

function start(t, until = 60000, responses = []) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });
  const uploads = [], ended = [], cleared = [], states = [];
  let receive, error;
  const dispose = watchLiveLocation({
    until,
    gps: {
      watchPosition(ok, fail) { receive = ok; error = fail; return 0; },
      clearWatch(id) { cleared.push(id); },
    },
    status: state => states.push(state),
    finish: reason => { ended.push(reason); dispose(); },
    upload: async (point, signal) => {
      uploads.push({ point, signal });
      return responses.shift() || { success: true };
    },
  });
  return {
    move: latitude => receive({ coords: { latitude, longitude: 0 } }),
    deny: () => error({ code: 1 }),
    tick: async ms => { t.mock.timers.tick(ms); await Promise.resolve(); },
    ended, cleared, uploads, states, dispose,
  };
}

test("a stationary live share expires and drops late callbacks", async t => {
  const watch = start(t, 3000);
  await watch.tick(3000);
  watch.move(0);
  await watch.tick(8000);
  assert.deepEqual(watch.ended, ["expired"]);
  assert.deepEqual(watch.cleared, [0]);
  assert.equal(watch.uploads.length, 0);
});

test("GPS errors and offline retries do not send stale fixes", async t => {
  const watch = start(t, 60000, [{ success: false }]);
  watch.move(0);
  await watch.tick(1);
  assert.deepEqual(watch.states, ["Reconnecting"]);
  watch.move(1);
  watch.move(2);
  await watch.tick(15000);
  watch.move(3);
  watch.move(4);
  await watch.tick(8000);
  assert.deepEqual(watch.uploads.map(x => x.point.lat), [0, 2, 4]);
  watch.move(5);
  watch.deny();
  await watch.tick(60000);
  assert.deepEqual(watch.ended, ["denied"]);
  assert.deepEqual(watch.cleared, [0]);
  assert.equal(watch.uploads.length, 3);
});

test("stopping cancels an in-flight request and the queued fix", async t => {
  let complete;
  const watch = start(t, 60000, [new Promise(resolve => { complete = resolve; })]);
  watch.move(3);
  await watch.tick(1);
  watch.move(4);
  await watch.tick(10000);
  watch.dispose();
  assert.equal(watch.uploads[0].signal.aborted, true);
  complete({ success: true });
  await watch.tick(60000);
  assert.equal(watch.uploads.length, 1);
  assert.deepEqual(watch.ended, []);
});

test("map requests cover the display, wrapping longitude and clamping polar tiles", () => {
  assert.ok(validPoint(0, 0));
  assert.ok(!validPoint(null, 0) && !validPoint(91, 0) && !validPoint(0, -181));
  for (const lat of [-90, 0, 90]) {
    const map = getMapView(lat, 180, 3, 700, 400, { x: 0, y: 0 });
    assert.equal(map.x, 350);
    assert.ok(map.y >= -1 && map.y <= 401);
    for (const { url, left, top } of map.tiles) {
      assert.match(url, /^https:\/\/tile\.openstreetmap\.org\/3\/[0-7]\/[0-7]\.png$/);
      assert.ok(left < 700 && top < 400 && left > -256 && top > -256);
    }
  }
});
