import { test } from "node:test";
import assert from "node:assert/strict";
import { proxyDownloadFile } from "../src/controllers/chat.controller.js";

function createMockRes() {
  const headers = {};
  const chunks = [];
  const handlers = {};
  return {
    statusCode: 200,
    headersSent: false,
    jsonBody: null,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.headersSent = true;
      this.jsonBody = body;
      return this;
    },
    send(buf) {
      this.headersSent = true;
      chunks.push(Buffer.from(buf));
      return this;
    },
    write(chunk) {
      this.headersSent = true;
      chunks.push(Buffer.from(chunk));
      return true;
    },
    end(chunk) {
      if (chunk) chunks.push(Buffer.from(chunk));
      this.headersSent = true;
      this.ended = true;
    },
    destroy() {
      this.destroyed = true;
    },
    on(event, fn) {
      handlers[event] = fn;
    },
    once(event, fn) {
      handlers[event] = fn;
    },
    removeListener(event) {
      delete handlers[event];
    },
    emit(event) {
      handlers[event]?.();
    },
    get bodyText() {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

function createMockReq(query) {
  const handlers = {};
  return {
    query,
    on(event, fn) {
      handlers[event] = fn;
    },
    emit(event) {
      handlers[event]?.();
    },
  };
}

test("proxyDownloadFile follows a safe redirect and streams body", async () => {
  const origFetch = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (targetUrl) => {
    seen.push(String(targetUrl));
    if (seen.length === 1) {
      return new Response(null, {
        status: 302,
        headers: { location: "https://cdn.example.com/final.txt" },
      });
    }
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("hello "));
          controller.enqueue(new TextEncoder().encode("stream"));
          controller.close();
        },
      }),
      { status: 200, headers: { "content-type": "text/plain" } }
    );
  };

  try {
    const req = createMockReq({ url: "https://files.example.com/start", filename: "final.txt" });
    const res = createMockRes();
    await proxyDownloadFile(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.bodyText, "hello stream");
    assert.deepEqual(seen, ["https://files.example.com/start", "https://cdn.example.com/final.txt"]);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("proxyDownloadFile blocks unsafe redirects and redirect loops", async () => {
  const origFetch = globalThis.fetch;

  globalThis.fetch = async () =>
    new Response(null, {
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data/" },
    });
  try {
    const resUnsafe = createMockRes();
    await proxyDownloadFile(createMockReq({ url: "https://files.example.com/bad" }), resUnsafe);
    assert.equal(resUnsafe.statusCode, 400);

    let hop = 0;
    globalThis.fetch = async () =>
      new Response(null, {
        status: 302,
        headers: { location: `https://files.example.com/loop-${++hop}` },
      });
    const resLoop = createMockRes();
    await proxyDownloadFile(createMockReq({ url: "https://files.example.com/loop-0" }), resLoop);
    assert.equal(resLoop.statusCode, 400);
    assert.match(resLoop.jsonBody?.error || "", /too many redirects/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("proxyDownloadFile rejects oversized declared content-length and destroys oversized stream", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(null, {
      status: 200,
      headers: { "content-type": "application/octet-stream", "content-length": String(30 * 1024 * 1024) },
    });
  try {
    const resDeclared = createMockRes();
    await proxyDownloadFile(createMockReq({ url: "https://files.example.com/huge.bin", filename: "huge.bin" }), resDeclared);
    assert.equal(resDeclared.statusCode, 413);

    globalThis.fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(15 * 1024 * 1024));
            controller.enqueue(new Uint8Array(15 * 1024 * 1024));
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "application/octet-stream" } }
      );
    const resStream = createMockRes();
    await proxyDownloadFile(createMockReq({ url: "https://files.example.com/big.bin", filename: "big.bin" }), resStream);
    assert.equal(resStream.destroyed, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});
