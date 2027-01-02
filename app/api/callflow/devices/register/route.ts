import { NextRequest, NextResponse } from "next/server";
import { readCallFlowBearer } from "@/lib/callflow-auth";
import { getDbPool } from "@/lib/db";

export async function POST(request: NextRequest) {
  const identity = await readCallFlowBearer(request);
  if (!identity) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json() as Record<string, unknown>;
  const installId = String(body.installId || "").trim();
  if (!installId) return NextResponse.json({ error: "installId is required." }, { status: 400 });
  if (identity.sessionId) {
    if (identity.deviceId !== installId) return NextResponse.json({ error: "Session device mismatch." }, { status: 403 });
    return NextResponse.json({ deviceId: identity.deviceId, status: "ACTIVE" });
  }
  const database = getDbPool();
  if (!database) return NextResponse.json({ error: "CRM database is unavailable." }, { status: 503 });
  const deviceId = `cf-${identity.userId}-${installId}`;
  const registered = { ...body, deviceId, userId: identity.userId, status: "ACTIVE", registeredAt: new Date().toISOString() };
  // Modify only the device list, using the latest row even during concurrent sign-ins.
  const result = await database.query(`
    UPDATE app_state SET integrations = jsonb_set(
      COALESCE(NULLIF(integrations, 'null'::jsonb), '{}'::jsonb), '{callflow}',
      (CASE WHEN jsonb_typeof(integrations->'callflow') = 'object'
        THEN integrations->'callflow' ELSE '{}'::jsonb END) ||
      jsonb_build_object('devices', jsonb_build_array($1::jsonb) || COALESCE((
        SELECT jsonb_agg(prior.device ORDER BY prior.n) FROM (
          SELECT device, n FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(integrations#>'{callflow,devices}') = 'array'
              THEN integrations#>'{callflow,devices}' ELSE '[]'::jsonb END
          ) WITH ORDINALITY AS items(device, n)
          WHERE device->>'deviceId' IS DISTINCT FROM $2::text
          ORDER BY n LIMIT 499
        ) prior
      ), '[]'::jsonb))
    ), updated_at = now() WHERE id = 1
  `, [JSON.stringify(registered), deviceId]);
  if (result.rowCount !== 1) return NextResponse.json({ error: "CRM database is unavailable." }, { status: 503 });
  return NextResponse.json({ deviceId, status: "ACTIVE" });
}
