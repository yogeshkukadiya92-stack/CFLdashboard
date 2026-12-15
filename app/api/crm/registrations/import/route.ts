import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { importLiveRegistrations, SheetAssignmentError } from "@/lib/crm-db";
import { isDbEnabled } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  if (!(await verifyAuthToken(request.cookies.get(AUTH_COOKIE_NAME)?.value))) {
    return NextResponse.json({ error: "Sign in as an admin to import workshop registrations." }, { status: 401 });
  }
  if (!(await isDbEnabled())) {
    return NextResponse.json({ error: "Server storage is unavailable." }, { status: 503 });
  }

  const rows = await request.json().catch(() => null);
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 100) {
    return NextResponse.json({ error: "Send between 1 and 100 registrations per batch." }, { status: 400 });
  }
  if (rows.some(row => !row || typeof row !== "object" || Array.isArray(row)
    || ![row.id, row.fullName, row.workshopId, row.workshopTitle].every(value => typeof value === "string" && value.trim())
    || (row.importSalesPersonId !== undefined && (typeof row.importSalesPersonId !== "string" || !row.importSalesPersonId.trim()))
    || typeof row.mobile !== "string" || !/^\d{10}$/.test(row.mobile))) {
    return NextResponse.json({ error: "The batch contains a registration with missing or invalid required fields." }, { status: 400 });
  }

  try {
    await importLiveRegistrations(rows);
    return NextResponse.json({ imported: rows.length });
  } catch (error) {
    if (error instanceof SheetAssignmentError) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "The server could not save this batch." }, { status: 500 });
  }
}
