import { NextRequest, NextResponse } from "next/server";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { callReportBounds, importedCallReportQuery, nativeCallReportQuery } from "@/lib/call-report";
import type { CallFlowCallRecord } from "@/lib/callflow-connector";
import { getDbPool } from "@/lib/db";

export async function GET(request: NextRequest) {
  if (!await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const dates = request.nextUrl.searchParams;
  const bounds = callReportBounds(dates.get("from") ?? "", dates.get("to") ?? "");
  if (!bounds) return NextResponse.json({ error: "Invalid call date range" }, { status: 400 });
  const db = getDbPool();
  if (!db) return NextResponse.json({ error: "Database unavailable" }, { status: 503 });

  const values = [bounds.start, bounds.end];
  const [native, imported] = await Promise.all([
    db.query<{ payload: CallFlowCallRecord }>(nativeCallReportQuery, values),
    db.query<{ payload: CallFlowCallRecord }>(importedCallReportQuery, values).catch((error) => {
      // Workspaces that have never imported call history do not have this table.
      if (error.code === "42P01") return { rows: [] };
      throw error;
    }),
  ]);

  return NextResponse.json(
    { records: [...native.rows, ...imported.rows].map((row) => row.payload) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
