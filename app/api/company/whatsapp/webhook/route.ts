import { cloudReady, verifyChallenge, verifySignature } from "@/lib/whatsapp-cloud";
import { parseWebhook } from "@/lib/whatsapp-events";
import { ingestBatch } from "@/lib/whatsapp-webhook";
import { json, readBytes } from "@/lib/whatsapp-http";
import { InboxError } from "@/lib/whatsapp-inbox";

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const challenge = params.get("hub.challenge");
  if (params.get("hub.mode") !== "subscribe" || !challenge || challenge.length > 512 ||
      !verifyChallenge(params.get("hub.verify_token") || "")) return json({ message:"Forbidden." },403);
  return new Response(challenge, { headers: { "Content-Type":"text/plain", "Cache-Control":"no-store" } });
}

export async function POST(request: Request) {
  if (!cloudReady()) return json({ message:"Webhook not configured." },503);
  try {
    const raw = await readBytes(request,3*1024*1024);
    if (!verifySignature(raw,request.headers.get("x-hub-signature-256") || "")) return json({ message:"Invalid signature." },403);
    let payload;
    try { payload = JSON.parse(raw.toString("utf8")); } catch { return json({message:"Invalid JSON."},400); }
    for (const batch of parseWebhook(payload)) await ingestBatch(batch);
    return json({ received:true });
  } catch (error) {
    if (error instanceof InboxError) return json({ message:error.message },error.status);
    // Ask Meta to retry. Previously committed batches are idempotent.
    return json({ message:"Temporarily unavailable." },503);
  }
}
