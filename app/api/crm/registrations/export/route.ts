import { listCrmRegistrations } from "@/lib/crm-db";
import { isDbEnabled } from "@/lib/db";

export const runtime = "nodejs";

const pageSize = 2000;
const columns = ["Registered At", "Client", "Email", "Mobile", "City", "Workshop", "Batch", "Facilitator", "Status", "Source Status Code"];

function csvRow(values: unknown[]) {
  return values.map((value) => {
    const cell = value instanceof Date ? value.toISOString() : String(value ?? "");
    const safeCell = /^[\t\r\n]|^\s*[=+@-]/.test(cell) ? "'" + cell : cell;
    return '"' + safeCell.replaceAll('"', '""') + '"';
  }).join(",") + "\r\n";
}

export async function GET(request: Request) {
  if (!(await isDbEnabled())) {
    return Response.json({ error: "Historical data is unavailable." }, { status: 503 });
  }
  const params = new URL(request.url).searchParams;
  const loadPage = (cursor: string | null) => listCrmRegistrations({
    cursor,
    limit: pageSize,
    query: params.get("query") ?? "",
    status: params.get("status") ?? "",
    workshopId: params.get("workshopId") ?? ""
  }, pageSize);

  const encoder = new TextEncoder();
  try {
    let page = await loadPage(null);
    let firstPage = true;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (request.signal.aborted) {
          controller.error(request.signal.reason);
          return;
        }
        const header = firstPage ? "\uFEFF" + csvRow(columns) : "";
        if (!firstPage) page = await loadPage(page.nextCursor);
        firstPage = false;

        const rows = page.registrations.map((row) => csvRow([
          row.registered_at, row.client_name, row.email, row.mobile, row.city,
          row.workshop, row.batch, row.facilitator, row.status, row.source_status_code
        ]));
        controller.enqueue(encoder.encode(header + rows.join("")));
        if (!page.nextCursor) controller.close();
      }
    });
    return new Response(stream, {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": 'attachment; filename="historical-registrations.csv"',
        "Content-Type": "text/csv; charset=utf-8"
      }
    });
  } catch {
    return Response.json({ error: "Failed to download historical registrations." }, { status: 500 });
  }
}
