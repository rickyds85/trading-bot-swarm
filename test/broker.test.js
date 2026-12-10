import { test } from "node:test";
import assert from "node:assert";

test("retryableStatus flags only transient HTTP errors", async () => {
  const { retryableStatus } = await import("../src/broker.js");
  assert.strictEqual(retryableStatus(429), true);
  assert.strictEqual(retryableStatus(500), true);
  assert.strictEqual(retryableStatus(503), true);
  assert.strictEqual(retryableStatus(401), false);
  assert.strictEqual(retryableStatus(404), false);
  assert.strictEqual(retryableStatus(422), false);
  assert.strictEqual(retryableStatus(200), false);
});

test("broker request retries transient network failures then succeeds", async () => {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls < 3) {
      const e = new TypeError("fetch failed");
      e.cause = { code: "ECONNRESET" };
      throw e;
    }
    return new Response(JSON.stringify({ id: "acct-1" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    const { getAccount } = await import("../src/broker.js");
    const acct = await getAccount();
    assert.strictEqual(acct.id, "acct-1");
    assert.strictEqual(calls, 3);
  } finally {
    globalThis.fetch = orig;
  }
});

test("broker request surfaces the network cause after exhausting retries", async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => {
    const e = new TypeError("fetch failed");
    e.cause = { code: "ENOTFOUND" };
    throw e;
  };
  try {
    const { getAccount } = await import("../src/broker.js");
    await assert.rejects(() => getAccount(), /ENOTFOUND/);
  } finally {
    globalThis.fetch = orig;
  }
});
