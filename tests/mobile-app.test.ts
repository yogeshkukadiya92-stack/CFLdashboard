import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const worker = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

function harness(offline = false) {
  const handlers: Record<string, (event: any) => void> = {};
  const cached: string[] = [];
  const removed: string[] = [];
  const offlineResponse = { offline: true };
  const networkResponse = { online: true };
  runInNewContext(worker, {
    URL, Response,
    fetch: async () => { if (offline) throw new Error("Offline"); return networkResponse; },
    caches: {
      open: async () => ({ add: async (url: string) => { cached.push(url); } }),
      keys: async () => ["unrelated-cache", "cfl-offline-old", "cfl-offline-v1"],
      delete: async (key: string) => { removed.push(key); return true; },
      match: async () => offlineResponse
    },
    self: {
      location: { origin: "https://cfl.example" },
      addEventListener: (name: string, handler: (event: any) => void) => { handlers[name] = handler; },
      skipWaiting: async () => {},
      clients: { claim: async () => {} }
    }
  });
  return { handlers, cached, removed, offlineResponse, networkResponse };
}

test("mobile worker precaches only the public offline notice", async () => {
  const h = harness();
  let ready: Promise<unknown> | undefined;
  h.handlers.install({ waitUntil: (promise: Promise<unknown>) => { ready = promise; } });
  await ready;
  assert.deepEqual(h.cached, ["/offline.html"]);
  h.handlers.activate({ waitUntil: (promise: Promise<unknown>) => { ready = promise; } });
  await ready;
  assert.deepEqual(h.removed, ["cfl-offline-old"], "Never remove another app's caches");
});

test("mobile worker never intercepts APIs, mutations, assets or foreign origins", () => {
  const h = harness();
  for (const request of [
    { method: "POST", mode: "navigate", url: "https://cfl.example/api/state" },
    { method: "GET", mode: "cors", url: "https://cfl.example/api/state" },
    { method: "GET", mode: "no-cors", url: "https://cfl.example/_next/static/app.js" },
    { method: "GET", mode: "navigate", url: "https://other.example/" }
  ]) {
    h.handlers.fetch({ request, respondWith: () => assert.fail(`Unexpected interception: ${request.url}`) });
  }
});

test("mobile navigation always uses the network and falls back only on a network failure", async () => {
  for (const offline of [false, true]) {
    const h = harness(offline);
    let response: Promise<unknown> | undefined;
    h.handlers.fetch({
      request: { method: "GET", mode: "navigate", url: "https://cfl.example/crm/today" },
      respondWith: (promise: Promise<unknown>) => { response = promise; }
    });
    assert.equal(await response, offline ? h.offlineResponse : h.networkResponse);
    assert.deepEqual(h.cached, [], "Never cache authenticated HTML");
  }
});
