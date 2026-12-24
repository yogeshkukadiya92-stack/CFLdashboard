import "server-only";
import { requirePlatformPool } from "./platform/database.ts";
import { deriveBillingAccess } from "./subscription-policy.ts";
import type { WaBatch } from "./whatsapp-events.ts";

// Called only after raw-body HMAC verification. No tenant comes from the URL or user input.
export async function ingestBatch({ account, phone, events }: WaBatch) {
  const client = await requirePlatformPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('callflow.wa_phone',$1,true),set_config('callflow.wa_account',$2,true)", [phone, account]);
    const route = (await client.query(`
      SELECT id,tenant_id FROM callflow_wa_numbers WHERE active AND phone_id=$1 AND waba_id=$2
    `, [phone, account])).rows[0];
    if (!route) { await client.query("ROLLBACK"); return; }
    const { id: line, tenant_id: tenant } = route;
    await client.query("SELECT set_config('callflow.tenant_id',$1,true)", [tenant]);
    const gate = (await client.query(`
      SELECT p.status,p.access_until,p.grace_until,n.connected_at
      FROM callflow_wa_numbers n JOIN callflow_companies c ON c.id=n.tenant_id
      LEFT JOIN callflow_billing_profiles p ON p.tenant_id=c.id
      WHERE c.status='active' AND n.tenant_id=$1 AND n.id=$2 AND n.active AND n.waba_id=$3
      FOR SHARE OF n
    `, [tenant, line, account])).rows[0];
    if (!gate || deriveBillingAccess(gate.status ? gate : null).mode !== "FULL") {
      await client.query("ROLLBACK");
      return;
    }

    for (const event of events) {
      if (event.kind === "status") {
        // Early delivery callbacks can precede the Graph POST response. Bind by the
        // opaque request UUID only while the provider ID is still unknown.
        await client.query(`
          UPDATE callflow_wa_messages m SET provider_id=$3,status=$4
          FROM callflow_wa_threads t
          WHERE m.tenant_id=$1 AND m.number_id=$2 AND m.direction='out'
            AND t.tenant_id=m.tenant_id AND t.id=m.thread_id AND t.customer=$6
            AND (m.provider_id=$3 OR (m.provider_id IS NULL AND m.request_id=$5::uuid))
            AND CASE $4
              WHEN 'read' THEN m.status<>'read'
              WHEN 'delivered' THEN m.status NOT IN ('read','delivered')
              WHEN 'failed' THEN m.status NOT IN ('read','delivered','failed')
              WHEN 'sent' THEN m.status IN ('sending','unknown','accepted')
              ELSE false END
        `, [tenant, line, event.id, event.status, event.requestId, event.customer]);
        continue;
      }
      if (event.at.getTime() < Math.floor(gate.connected_at.getTime() / 1000) * 1000) continue;
      // Create the conversation and message atomically. A retry must not affect
      // last activity, the contact's name, opt-out state, or the response window.
      const params = [tenant, line, event.customer, event.at, event.name];
      await client.query(`
        INSERT INTO callflow_wa_threads(tenant_id,number_id,customer,inbound_at,last_at,name)
        VALUES ($1,$2,$3,$4,$4,$5) ON CONFLICT (tenant_id,number_id,customer) DO NOTHING
      `, params);
      const message = await client.query(`
        INSERT INTO callflow_wa_messages(tenant_id,number_id,thread_id,direction,provider_id,body,sent_at,status)
        SELECT $1,$2,id,'in',$4,$5,$6,'received' FROM callflow_wa_threads
        WHERE tenant_id=$1 AND number_id=$2 AND customer=$3
        ON CONFLICT (tenant_id,number_id,provider_id) DO NOTHING RETURNING thread_id
      `, [tenant, line, event.customer, event.id, event.body, event.at]);
      if (message.rowCount) {
        const stop = /^(stop|unsubscribe|stop all|બંધ કરો|બંધ|बंद करें)[.!]?$/iu.test(event.body);
        await client.query(`
          UPDATE callflow_wa_threads SET
            name=CASE WHEN $5<>'' AND $4>=inbound_at THEN $5 ELSE name END,
            inbound_at=greatest(inbound_at,$4),last_at=greatest(last_at,$4),stopped=stopped OR $6
          WHERE tenant_id=$1 AND number_id=$2 AND customer=$3
        `, [...params, stop]);
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}
