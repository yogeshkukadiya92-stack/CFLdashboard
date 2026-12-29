import { signingKey } from "@/lib/waply-key";
import { readLp } from "@/lib/waply-pdc";
import { registerLpInquiry } from "@/lib/waply-lp-registration";

export const runtime = "nodejs";
let checked = 0;
let assigned = false;

export async function POST(req: Request) {
  const signature = req.headers.get("x-waply-signature") || "";
  if (!/^[A-Za-z0-9+/]{86}==$/.test(signature)) return new Response(null, { status: 401 });
  const size = Number(req.headers.get("content-length"));
  if (!size || size > 4096) return new Response(null, { status: 413 });
  try {
    const message = readLp(await req.text(), signature, await signingKey());
    if (!message) return new Response(null, { status: 401 });
    if ("probe" in message) {
      if (Date.now() - checked > 60000) {
        const result = await registerLpInquiry({ id: "", mobile: "", name: "" }, true);
        checked = Date.now();
        assigned = result.assigned;
      }
      return Response.json({ accepted: true, assigned });
    }
    // A successful commit is durable even when a salesperson is temporarily
    // unavailable. The CFL assignment recovery worker owns those retries.
    const result = await registerLpInquiry(message.lead);
    return Response.json({ accepted: true, assigned: result.assigned });
  } catch {
    return Response.json({ accepted: false }, { status: 503 });
  }
}

export async function GET() {
  const connected = Date.now() - checked < 20 * 60000;
  return Response.json({ connected, ready: connected && assigned }, { headers: { "Cache-Control": "no-store" } });
}
