import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { registerHooks } from "node:module";
import test, { afterEach, beforeEach } from "node:test";

// Next resolves this marker to an empty module for the server build.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    return nextResolve(specifier, context);
  }
});
const {
  CloudError, cloudReady, connectCloud, decryptToken, encryptToken, sendText, verifyChallenge, verifySignature
} = await import("../lib/whatsapp-cloud.ts");
hooks.deregister();

const config = {
  CALLFLOW_WA_APP_ID: "12345",
  CALLFLOW_WA_APP_SECRET: "example-app-secret",
  CALLFLOW_WA_VERIFY_TOKEN: "test-challenge",
  CALLFLOW_WA_GRAPH_VERSION: "v23.0",
  CALLFLOW_WA_ENCRYPTION_KEY: randomBytes(32).toString("base64")
};
const original = Object.fromEntries(Object.keys(config).map(name => [name, process.env[name]]));
const originalFetch = globalThis.fetch;
const token = "test-token+with/symbols=";
const wabaId = "123456";
const phoneId = "987654";
const customer = "919876543210";
const debug = {
  is_valid: true, app_id: config.CALLFLOW_WA_APP_ID, expires_at: 0,
  scopes: ["whatsapp_business_management", "whatsapp_business_messaging"]
};
const numbers = { data: [{ id: phoneId, display_phone_number: "+91 98765 00000" }] };
const calls: Array<{ url: URL; init: RequestInit }> = [];
const responses: Array<Response | Error> = [];

beforeEach(() => {
  Object.assign(process.env, config);
  calls.length = 0;
  responses.length = 0;
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ url: new URL(String(input)), init });
    const response = responses.shift();
    if (!response) throw new Error("Unexpected network call");
    if (response instanceof Error) throw response;
    return response;
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  for (const [name, value] of Object.entries(original)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function safeError(uncertain: boolean) {
  return (error: unknown) => {
    assert.ok(error instanceof CloudError);
    assert.equal(error.uncertain, uncertain);
    for (const secret of [token, config.CALLFLOW_WA_APP_SECRET, customer]) {
      assert.equal(error.message.includes(secret), false);
    }
    return true;
  };
}

test("cloud configuration fails closed without a pinned version or a canonical 32-byte key", async () => {
  assert.equal(cloudReady(), true);
  for (const name of Object.keys(config)) {
    delete process.env[name];
    assert.equal(cloudReady(), false);
    Object.assign(process.env, config);
  }
  process.env.CALLFLOW_WA_GRAPH_VERSION = "v23.0/../unexpected";
  await assert.rejects(connectCloud(wabaId, phoneId, token), safeError(false));
  process.env.CALLFLOW_WA_GRAPH_VERSION = config.CALLFLOW_WA_GRAPH_VERSION;
  for (const key of [randomBytes(31).toString("base64"), config.CALLFLOW_WA_ENCRYPTION_KEY + "!"]) {
    process.env.CALLFLOW_WA_ENCRYPTION_KEY = key;
    assert.equal(cloudReady(), false);
    assert.throws(() => encryptToken(token, "company-a", phoneId), safeError(false));
  }
  assert.equal(calls.length, 0);
});

test("token envelopes authenticate both tenant and business phone", () => {
  const encrypted = encryptToken(token, "company-a", phoneId);
  assert.notEqual(encrypted, encryptToken(token, "company-a", phoneId));
  assert.equal(encrypted.includes(token), false);
  assert.equal(decryptToken(encrypted, "company-a", phoneId), token);
  assert.throws(() => decryptToken(encrypted, "company-b", phoneId), safeError(false));
  assert.throws(() => decryptToken(encrypted, "company-a", "1234"), safeError(false));
  const tampered = encrypted.slice(0, 25) + (encrypted[25] === "a" ? "b" : "a") + encrypted.slice(26);
  for (const value of ["v1.", "v2." + encrypted.slice(3), tampered]) {
    assert.throws(() => decryptToken(value, "company-a", phoneId), safeError(false));
  }
});

test("webhook checks use exact raw bytes and reject unconfigured secrets", () => {
  const raw = Buffer.from('{ "text": "નમસ્તે" }');
  const signature = "sha256=" + createHmac("sha256", config.CALLFLOW_WA_APP_SECRET).update(raw).digest("hex");
  assert.equal(verifySignature(raw, signature), true);
  assert.equal(verifySignature(Buffer.concat([raw, Buffer.from(" ")]), signature), false);
  for (const invalid of ["", signature.slice(7), "sha256=0", signature + "!"]) {
    assert.equal(verifySignature(raw, invalid), false);
  }
  assert.equal(verifyChallenge(config.CALLFLOW_WA_VERIFY_TOKEN), true);
  assert.equal(verifyChallenge(config.CALLFLOW_WA_VERIFY_TOKEN + " "), false);
  delete process.env.CALLFLOW_WA_APP_SECRET;
  delete process.env.CALLFLOW_WA_VERIFY_TOKEN;
  assert.equal(verifySignature(raw, signature), false);
  assert.equal(verifyChallenge(""), false);
});

test("connection checks app and WABA membership before subscribing, rebuilding each cursor URL", async () => {
  responses.push(
    Response.json({ data: { ...debug, granular_scopes: [{ scope: debug.scopes[0], target_ids: [wabaId] }] } }),
    Response.json({ data: [], paging: { next: "https://untrusted.invalid/steal", cursors: { after: "a&b" } } }),
    Response.json(numbers),
    Response.json({ success: true })
  );
  assert.deepEqual(await connectCloud(wabaId, phoneId, token), { displayPhone: "+91 98765 00000" });
  assert.deepEqual(calls.map(({ url, init }) => [url.pathname, init.method]), [
    ["/v23.0/debug_token", "GET"], ["/v23.0/123456/phone_numbers", "GET"],
    ["/v23.0/123456/phone_numbers", "GET"], ["/v23.0/123456/subscribed_apps", "POST"]
  ]);
  assert.equal(calls[0].url.searchParams.get("input_token"), token);
  assert.equal(calls[2].url.searchParams.get("after"), "a&b");
  for (const [index, { url, init }] of calls.entries()) {
    assert.equal(url.origin, "https://graph.facebook.com");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    assert.ok(init.signal);
    const credential = index ? token : "12345|example-app-secret";
    assert.equal(new Headers(init.headers).get("authorization"), "Bearer " + credential);
    assert.equal(url.searchParams.get("appsecret_proof"),
      createHmac("sha256", config.CALLFLOW_WA_APP_SECRET).update(credential).digest("hex"));
  }
});

test("invalid credentials, wrong app and restricted grants stop before listing numbers", async () => {
  for (const fields of [
    { is_valid: false }, { app_id: "54321" }, { expires_at: 12 }, { data_access_expires_at: 123 },
    { scopes: debug.scopes.slice(1) },
    { scopes: debug.scopes.slice(0, 1) },
    { granular_scopes: [{ scope: debug.scopes[0], target_ids: ["other"] }] }
  ]) {
    const count = calls.length;
    responses.push(Response.json({ data: { ...debug, ...fields } }));
    await assert.rejects(connectCloud(wabaId, phoneId, token), safeError(false));
    assert.equal(calls.length, count + 1);
  }
});

test("wrong numbers, looping pagination and failed subscriptions cannot produce a connection", async () => {
  const page = { data: [], paging: { next: "more", cursors: { after: "repeated" } } };
  responses.push(Response.json({ data: debug }), Response.json(numbers));
  await assert.rejects(connectCloud(wabaId, "2222", token), safeError(false));
  responses.push(Response.json({ data: debug }), Response.json(page), Response.json(page));
  await assert.rejects(connectCloud(wabaId, phoneId, token), safeError(false));
  assert.equal(calls.length, 5);
  assert.ok(calls.every(({ init }) => init.method === "GET"));
  responses.push(Response.json({ data: debug }), Response.json(numbers), Response.json({ success: false }));
  await assert.rejects(connectCloud(wabaId, phoneId, token), safeError(false));
});

test("text send includes the exact sender, customer and opaque correlation ID", async () => {
  responses.push(Response.json({ messages: [{ id: "wamid.example" }] }));
  assert.equal(await sendText(phoneId, token, customer, "નમસ્તે", "req-123"), "wamid.example");
  assert.equal(calls.length, 1);
  const { init, url } = calls[0];
  assert.equal(url.pathname, "/v23.0/987654/messages");
  assert.equal(init.method, "POST");
  assert.equal(url.searchParams.has("input_token"), false);
  assert.deepEqual(JSON.parse(String(init.body)), {
    messaging_product: "whatsapp", recipient_type: "individual", to: customer, type: "text",
    text: { preview_url: false, body: "નમસ્તે" }, biz_opaque_callback_data: "req-123"
  });
});

test("ambiguous sends never retry or expose credentials or upstream errors", async () => {
  const sensitive = [token, config.CALLFLOW_WA_APP_SECRET, customer].join(" ");
  for (const response of [
    new Error(sensitive), new Response(sensitive, { status: 503 }), new Response(null, { status: 408 }),
    new Response("invalid JSON"), Response.json({ messages: [] }), Response.json({ messages: [{ id: "bad" }] })
  ]) {
    const count = calls.length;
    responses.push(response);
    await assert.rejects(sendText(phoneId, token, customer, "Hello", "req-1"), safeError(true));
    assert.equal(calls.length, count + 1);
  }
  responses.push(Response.json({ error: { code: 131047, message: sensitive } }, { status: 400 }));
  await assert.rejects(sendText(phoneId, token, customer, "Hello", "req-2"), safeError(false));
});

test("invalid paths, headers and payloads are rejected before sending", async () => {
  await assert.rejects(connectCloud("1234/../../", phoneId, token), safeError(false));
  await assert.rejects(sendText(phoneId, token + "\n", customer, "Hello", "id"), safeError(false));
  await assert.rejects(sendText(phoneId, token, customer, " ", "id"), safeError(false));
  await assert.rejects(sendText(phoneId, token, customer, "a".repeat(4097), "id"), safeError(false));
  assert.equal(calls.length, 0);
});
