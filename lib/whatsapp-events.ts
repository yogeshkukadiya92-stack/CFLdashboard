// Only persist explicitly supported fields. Never retain a full webhook payload.
type Inbound = { kind: "in"; id: string; customer: string; at: Date; name: string; body: string };
type Receipt = { kind: "status"; id: string; status: string; requestId: string | null; customer: string };
export type WaBatch = { phone: string; account: string; events: (Inbound | Receipt)[] };
const objects = (list: unknown): Record<string, unknown>[] =>
  Array.isArray(list) ? list.filter(row => row && typeof row === "object" && !Array.isArray(row)) : [];
const obj = (value: unknown) => objects([value])[0] ?? {};
const clean = (value: unknown, max = 512) => typeof value === "string"
  ? value.replaceAll("\u0000", "").trim().slice(0, max) : "";
export const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const metaId = /^[1-9]\d{4,23}$/;
const customerId = /^[1-9]\d{5,14}$/;
const providerId = /^wamid\.\S{1,506}$/;

function body(message: Record<string, unknown>) {
  const type = clean(message.type, 40);
  const content = obj(message[type]);
  if (type === "text") return clean(content.body, 8192) || "[Empty message]";
  if (type === "button") return clean(content.text) || "[Button]";
  if (type === "interactive") {
    return clean(obj(content.button_reply).title) || clean(obj(content.list_reply).title) || "[Interactive message]";
  }
  const label = ["image", "audio", "video", "document", "sticker", "location", "contacts", "order", "reaction"].includes(type)
    ? type.charAt(0).toUpperCase() + type.slice(1) : "Unsupported message";
  return ["[" + label + "]", clean(content.caption, 2048) || clean(content.filename) || clean(content.emoji)].filter(Boolean).join(" ");
}

export function parseWebhook(payload: unknown, now = Date.now()) {
  const root = obj(payload);
  const batches: WaBatch[] = [];
  if (root.object !== "whatsapp_business_account") return batches;
  for (const entry of objects(root.entry)) {
    const account = clean(entry.id);
    if (!metaId.test(account)) continue;
    for (const change of objects(entry.changes)) {
      const value = obj(change.value);
      const phone = clean(obj(value.metadata).phone_number_id);
      if (change.field !== "messages" || value.messaging_product !== "whatsapp" || !metaId.test(phone)) continue;
      const contacts = new Map(objects(value.contacts).map(c => [c.wa_id, clean(obj(c.profile).name, 120)]));
      const events: WaBatch["events"] = [];
      for (const msg of objects(value.messages)) {
        const id = clean(msg.id), customer = clean(msg.from), ms = Number(msg.timestamp) * 1000;
        if (!providerId.test(id) || !customerId.test(customer) || !Number.isSafeInteger(ms)
          || ms < 1_500_000_000_000 || ms > now + 300_000 || msg.type === "system") continue;
        events.push({ kind: "in", id, customer, at: new Date(Math.min(ms, now)), name: contacts.get(customer) || "", body: body(msg) });
      }
      for (const receipt of objects(value.statuses)) {
        const id = clean(receipt.id), status = clean(receipt.status), customer = clean(receipt.recipient_id);
        const key = clean(receipt.biz_opaque_callback_data);
        if (!providerId.test(id) || !customerId.test(customer) || !["sent","delivered","read","failed"].includes(status)) continue;
        events.push({ kind: "status", id, customer, status, requestId: uuidPattern.test(key) ? key : null });
      }
      if (events.length) batches.push({ phone, account, events });
    }
  }
  return batches;
}
