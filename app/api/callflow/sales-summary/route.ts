import { createHmac, timingSafeEqual } from "node:crypto";
import { requirePlatformPool } from "@/lib/platform/database";
import {
  callReportBounds,
  nativeCallReportQuery,
  importedCallReportQuery,
} from "@/lib/call-report";
import { summarize } from "@/lib/cfl-sales-summary";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: Request) {
  const key = process.env.CALLFLOW_DIRECTORY_TOKEN?.trim();
  const url = new URL(request.url);
  const from = url.searchParams.get("from") ?? "",
    to = url.searchParams.get("to") ?? "";
  const ts = request.headers.get("x-report-time") ?? "";
  const signature = request.headers.get("x-report-signature") ?? "";
  if (
    !key ||
    key.length < 32 ||
    !/^\d{13}$/.test(ts) ||
    Math.abs(Date.now() - Number(ts)) > 90000 ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, "hex"),
      createHmac("sha256", key)
        .update(["cfl-sales-v1", ts, from, to].join("|"))
        .digest(),
    )
  )
    return new Response(null, { status: 401, headers });
  const range = callReportBounds(from, to);
  if (!range || Date.parse(range.end) - Date.parse(range.start) > 31 * 86400000)
    return new Response(null, { status: 400, headers });
  try {
    const db = requirePlatformPool();
    const {
      rows: [state],
    } = await db.query(`SELECT sales_people,workshops,leads,
      to_regclass('public.cfl_imported_calls') is not null as imports,
      to_regclass('public.cfl_registration_records') is not null as registry
      FROM app_state WHERE id=1`);
    const args = [range.start, range.end];
    const calls = await db.query(
      nativeCallReportQuery +
        (state.imports ? " UNION ALL " + importedCallReportQuery : ""),
      args,
    );
    const regs = await db.query(
      `SELECT payload->>'crmSalesPersonId' as "crmSalesPersonId",
      payload->>'assignedSalesPersonId' as "assignedSalesPersonId",payload->>'crmLeadId' as "crmLeadId",
      payload->>'amountPaid' as "amountPaid",payload->>'amountDue' as "amountDue",payload->>'createdAt' as "createdAt"
      FROM ` +
        (state.registry
          ? "cfl_registration_records"
          : "app_state, lateral jsonb_array_elements(registrations) as r(payload) WHERE app_state.id=1"),
    );
    return Response.json(
      summarize(
        state,
        calls.rows.map((r) => r.payload),
        regs.rows,
        Date.parse(range.start),
        Date.parse(range.end),
      ),
      { headers },
    );
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
