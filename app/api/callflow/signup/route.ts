import { requestTeamAccess, TeamAccessError } from "@/lib/team-access";

const reply = (body: object, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    return reply({ error: "Use JSON." }, 415);
  const reader = request.body?.getReader();
  if (!reader) return reply({ error: "Enter your signup details." }, 400);
  let input: unknown;
  try {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) {
        await reader.cancel();
        return reply({ error: "Request too large." }, 413);
      }
      chunks.push(value);
    }
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return reply({ error: "Invalid signup details." }, 400);
  }
  try {
    await requestTeamAccess(input);
    return reply({ status: "pending" }, 202);
  } catch (error) {
    if (error instanceof TeamAccessError) return reply({ error: error.message }, error.status);
    return reply({ error: "Team signup is temporarily unavailable." }, 503);
  }
}
