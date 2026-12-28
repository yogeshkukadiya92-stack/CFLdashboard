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
export function readPdc(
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
    const payload = message.parse(JSON.parse(raw));
    return Math.abs(now - payload.at) <= 300000 ? payload : null;
  } catch {
    return null;
  }
}
