import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";
const lead = z.strictObject({
  id: z.string().uuid(),
  mobile: z.string().regex(/^\d{10,15}$/),
  name: z.string().trim().min(1).max(160),
  city: z.string().max(100),
  description: z.string().trim().min(1).max(1000),
});
export type PdcLead = z.infer<typeof lead>;
const at = z.number().int();
const message = z.union([
  z.strictObject({ at, probe: z.literal(true) }),
  z.strictObject({ at, lead }),
]);
// Each signed envelope has a distinct strict schema. A PDC request can never
// be replayed into the LP workshop, including its connectivity checks.
const lpBase = { at, purpose: z.literal("lp-inquiry") };
const lpMessage = z.union([
  z.strictObject({ ...lpBase, probe: z.literal(true) }),
  z.strictObject({ ...lpBase, lead: z.strictObject({
    id: z.string().uuid(),
    mobile: z.string().regex(/^[1-9]\d{7,14}$/),
    name: z.string().trim().max(160)
  }) }),
]);
export function readLp(raw: string, signature: string, key: string, now = Date.now()) {
  return verified(lpMessage, raw, signature, key, now);
}
export function readPdc(raw: string, signature: string, key: string, now = Date.now()) {
  return verified(message, raw, signature, key, now);
}
function verified<T extends { at: number }>(
  schema: z.ZodType<T>,
  raw: string,
  signature: string,
  key: string,
  now = Date.now(),
) {
  try {
    const publicKey = createPublicKey({
      key: Buffer.from(key, "base64"),
      type: "spki",
      format: "der",
    });
    if (
      publicKey.asymmetricKeyType !== "ed25519" ||
      !verify(
        null,
        Buffer.from(raw),
        publicKey,
        Buffer.from(signature, "base64"),
      )
    )
      return null;
    const payload = schema.parse(JSON.parse(raw));
    return Math.abs(now - payload.at) <= 300000 ? payload : null;
  } catch {
    return null;
  }
}
