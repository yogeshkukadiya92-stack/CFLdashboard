import { ensurePersistenceTable, ensureRegistrationRecordsTable, getDbPool } from "@/lib/db";
import { amountInPaise, applyManualPayment } from "@/lib/manual-workshop-payment";
import type { RegistrationEntry } from "@/lib/types";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const { registrationId, workshopId, paymentId } = body ?? {};
  const paise = amountInPaise(body?.amount);
  if (typeof registrationId !== "string" || !registrationId || typeof workshopId !== "string" || !workshopId
    || typeof paymentId !== "string" || !/^[\da-f-]{36}$/i.test(paymentId) || paise === null || paise <= 0) {
    return NextResponse.json({ error: "Enter a valid payment amount." }, { status: 400 });
  }

  const database = getDbPool();
  if (!database) return NextResponse.json({ error: "Database is unavailable." }, { status: 503 });

  try {
    await ensurePersistenceTable();
    await ensureRegistrationRecordsTable();

    const client = await database.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<{ payload: RegistrationEntry; workshopFee: string | null }>(`
        SELECT record.payload, pricing.fee AS "workshopFee"
        FROM cfl_registration_records record
        JOIN app_state state ON state.id = 1
        JOIN LATERAL (
            SELECT workshop->>'feesWithTax' AS fee
            FROM jsonb_array_elements(state.workshops) workshop
            WHERE workshop->>'id' = $2 AND workshop->'isPaid' = 'true'::jsonb
              AND (record.workshop_id = $2 OR (
                LOWER(TRIM(record.payload->>'workshopTitle')) = LOWER(TRIM(workshop->>'name'))
                AND NOT EXISTS (
                  SELECT 1 FROM cfl_registration_records exact WHERE exact.workshop_id = $2
                )
              ))
            LIMIT 1
        ) pricing ON TRUE
        WHERE record.external_id = $1
        FOR UPDATE OF record
      `, [registrationId, workshopId]);
      const row = result.rows[0];
      const registration = row?.payload;
      if (!registration) {
        return NextResponse.json({ error: "Registration was not found in this paid workshop." }, { status: 404 });
      }

      if (registration.manualPaymentIds?.includes(paymentId)) {
        return NextResponse.json({ registration });
      }

      const payment = applyManualPayment(registration, paise, row.workshopFee);
      if (!payment) {
        return NextResponse.json({ error: "Payment exceeds the current pending amount.", registration }, { status: 409 });
      }
      const changes = { ...payment, manualPaymentIds: [...(registration.manualPaymentIds ?? []), paymentId] };
      const updated = await client.query<{ payload: RegistrationEntry }>(`
        UPDATE cfl_registration_records
        SET payload = payload || $2::jsonb, updated_at = NOW()
        WHERE external_id = $1
        RETURNING payload
      `, [registrationId, JSON.stringify(changes)]);
      await client.query("COMMIT");
      return NextResponse.json({ registration: updated.rows[0].payload });
    } finally {
      await client.query("ROLLBACK").catch(() => undefined);
      client.release();
    }
  } catch {
    return NextResponse.json({ error: "Could not save the payment. Please try again." }, { status: 500 });
  }
}
