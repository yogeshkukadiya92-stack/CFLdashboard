import "server-only";
import {
  createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual
} from "node:crypto";

export class CloudError extends Error {
  readonly uncertain: boolean;

  constructor(message: string, uncertain = false) {
    super(message);
    this.name = "CloudError";
    this.uncertain = uncertain;
  }
}

const idPattern = /^[1-9]\d{0,31}$/;
const invalidConfiguration = "WhatsApp is not configured. Contact your administrator.";
const uncertainSend = "Meta did not confirm the reply. Check its status before sending again.";
const requiredScopes = ["whatsapp_business_management", "whatsapp_business_messaging"];

function encryptionKey() {
  const encoded = process.env.CALLFLOW_WA_ENCRYPTION_KEY?.trim() ?? "";
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) throw new CloudError(invalidConfiguration);
  return key;
}

function configuration() {
  const appId = process.env.CALLFLOW_WA_APP_ID?.trim() ?? "";
  const secret = process.env.CALLFLOW_WA_APP_SECRET?.trim() ?? "";
  const version = process.env.CALLFLOW_WA_GRAPH_VERSION?.trim() ?? "";
  if (!idPattern.test(appId) || !secret || !/^v[1-9]\d{0,2}\.\d{1,2}$/.test(version)
      || !process.env.CALLFLOW_WA_VERIFY_TOKEN?.trim()) {
    throw new CloudError(invalidConfiguration);
  }
  encryptionKey();
  return { appId, secret, version };
}

export function cloudReady(): boolean {
  try { configuration(); return true; } catch { return false; }
}

function tokenContext(tenantId: string, phoneId: string) {
  return Buffer.from(JSON.stringify(["callflow-whatsapp-v1", tenantId, phoneId]));
}

function validateToken(token: string) {
  if (!/^[\x21-\x7e]{1,8192}$/.test(token)) throw new CloudError("Enter a valid Meta access token.");
}

export function encryptToken(token: string, tenantId: string, phoneId: string): string {
  validateToken(token);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(tokenContext(tenantId, phoneId));
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return "v1." + Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

export function decryptToken(encrypted: string, tenantId: string, phoneId: string): string {
  const key = encryptionKey();
  try {
    const payload = Buffer.from(encrypted.slice(3), "base64url");
    if (payload.length <= 28 || "v1." + payload.toString("base64url") !== encrypted) throw new Error();
    const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
    decipher.setAAD(tokenContext(tenantId, phoneId));
    decipher.setAuthTag(payload.subarray(12, 28));
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new CloudError("Cannot read the saved credentials. Reconnect this WhatsApp number.");
  }
}

export function verifySignature(raw: Buffer, signature: string): boolean {
  const secret = process.env.CALLFLOW_WA_APP_SECRET?.trim();
  if (!secret || !/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex"));
}

export function verifyChallenge(token: string): boolean {
  const expected = process.env.CALLFLOW_WA_VERIFY_TOKEN?.trim();
  if (!expected || !token) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(expected), digest(token));
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};

type GraphRequest = {
  path: string;
  token: string;
  query?: Record<string, string>;
  operation: "debug" | "phones" | "subscribe" | "send";
  body?: Json;
};

async function graph(config: ReturnType<typeof configuration>, signal: AbortSignal, request: GraphRequest) {
  const { path, token, query, operation, body } = request;
  const url = new URL(`https://graph.facebook.com/${config.version}/${path}`);
  url.search = new URLSearchParams({
    ...query, appsecret_proof: createHmac("sha256", config.secret).update(token).digest("hex")
  }).toString();
  const sending = operation === "send";
  let response: Response;
  try {
    response = await fetch(url, {
      method: sending || operation === "subscribe" ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal, cache: "no-store", redirect: "error"
    });
  } catch {
    // Errors may include a URL with the token under inspection. Never forward them.
    throw new CloudError(sending ? uncertainSend : "Could not reach Meta. Try connecting again.", sending);
  }
  const result = object(await response.json().catch(() => null));
  if (!response.ok || result.error) {
    if (sending && (response.status >= 500 || response.status === 408 || response.status < 400)) {
      throw new CloudError(uncertainSend, true);
    }
    if (response.status === 429) throw new CloudError("Meta rate limit reached. Try again later.");
    if (sending) {
      if (object(result.error).code === 131047) throw new CloudError("The customer reply window has closed.");
      throw new CloudError("Meta rejected the reply. Check the number and its messaging access.");
    }
    throw new CloudError("Meta rejected the connection. Check the app, permissions and account details.");
  }
  return result;
}

function hasAccountAccess(data: Json, wabaId: string) {
  const { scopes, granular_scopes: grants } = data;
  for (const expiry of [data.expires_at, data.data_access_expires_at]) {
    // Meta uses zero for tokens without an expiry date.
    if (expiry !== undefined && expiry !== 0 &&
        (typeof expiry !== "number" || !Number.isSafeInteger(expiry) || expiry * 1000 <= Date.now())) return false;
  }
  if (!Array.isArray(scopes) || !requiredScopes.every(scope => scopes.includes(scope))) return false;
  // A token may further restrict a scope to a subset of business accounts.
  if (grants === undefined) return true;
  return Array.isArray(grants) && grants.every(item => {
    const { scope, target_ids: targets } = object(item);
    return typeof scope === "string" && (!requiredScopes.includes(scope) || targets === undefined ||
      (Array.isArray(targets) && targets.includes(wabaId)));
  });
}

export async function connectCloud(wabaId: string, phoneId: string, token: string): Promise<{ displayPhone: string }> {
  if (!idPattern.test(wabaId) || !idPattern.test(phoneId)) throw new CloudError("Check the Meta account and phone IDs.");
  validateToken(token);
  const config = configuration();
  const signal = AbortSignal.timeout(20_000);
  const debug = await graph(config, signal, {
    operation: "debug", path: "debug_token", token: `${config.appId}|${config.secret}`, query: { input_token: token }
  });
  const data = object(debug.data);
  if (data.is_valid !== true || data.app_id !== config.appId || !hasAccountAccess(data, wabaId)) {
    throw new CloudError("Use a valid token for this app with WhatsApp management and messaging permissions.");
  }

  const seen = new Set<string>();
  let after = "";
  for (let page = 0; page < 20; page++) {
    const result = await graph(config, signal, {
      operation: "phones", path: `${wabaId}/phone_numbers`, token,
      query: { fields: "id,display_phone_number", limit: "100", ...(after && { after }) }
    });
    if (!Array.isArray(result.data)) throw new CloudError("Meta did not confirm the business phone numbers.");
    const phone = result.data.map(object).find(row => row.id === phoneId);
    if (phone) {
      const displayPhone = phone.display_phone_number;
      if (typeof displayPhone !== "string" || !displayPhone.trim() || displayPhone.length > 64) {
        throw new CloudError("Meta did not return the business phone number.");
      }
      const subscription = await graph(config, signal, {
        operation: "subscribe", path: `${wabaId}/subscribed_apps`, token
      });
      if (subscription.success !== true && subscription.success !== "true") {
        throw new CloudError("Meta did not confirm the webhook subscription.");
      }
      return { displayPhone: displayPhone.trim() };
    }
    // Never fetch a provider-supplied URL or forward credentials to another origin.
    const paging = object(result.paging);
    if (!paging.next) throw new CloudError("The phone ID does not belong to this WhatsApp Business account.");
    const cursor = object(paging.cursors).after;
    if (typeof cursor !== "string" || !cursor || cursor.length > 4096 || seen.has(cursor)) break;
    seen.add(cursor);
    after = cursor;
  }
  throw new CloudError("Could not finish checking the business account's phone numbers.");
}

export async function sendText(
  phoneId: string, token: string, customer: string, text: string, requestId: string
): Promise<string> {
  validateToken(token);
  if (!idPattern.test(phoneId) || !/^[1-9]\d{5,14}$/.test(customer) || !text.trim() ||
      [...text].length > 4096 || !/^[\w.:-]{1,512}$/.test(requestId)) {
    throw new CloudError("Check the recipient, message and request ID.");
  }
  const result = await graph(configuration(), AbortSignal.timeout(12_000), {
    operation: "send", path: `${phoneId}/messages`, token,
    body: {
      messaging_product: "whatsapp", recipient_type: "individual", to: customer, type: "text",
      text: { preview_url: false, body: text }, biz_opaque_callback_data: requestId
    }
  });
  const id = Array.isArray(result.messages) && object(result.messages[0]).id;
  if (typeof id !== "string" || !/^wamid\.\S{1,506}$/.test(id)) throw new CloudError(uncertainSend, true);
  return id;
}
