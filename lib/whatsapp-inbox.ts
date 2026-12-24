import "server-only";
import type { PoolClient } from "pg";
import type { CompanySession } from "./company-auth.ts";
import { withTenantTransaction } from "./platform/database.ts";
import { billingAccess } from "./subscription-billing.ts";
import { cloudReady, CloudError, connectCloud, decryptToken, encryptToken, sendText } from "./whatsapp-cloud.ts";
import { metaId, uuidPattern } from "./whatsapp-events.ts";
import { whatsappCrm } from "./whatsapp-crm.ts";

export class InboxError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function param(value: unknown, pattern: RegExp, label: string) {
  if (typeof value !== "string" || !pattern.test(value)) throw new InboxError(`Invalid ${label}.`);
  return value;
}

function cursor(raw: string | null, thread: boolean) {
  if (!raw) return [null, null];
  const [date, id, extra] = raw.split("|");
  const validId = thread ? uuidPattern : /^[1-9]\d{0,17}$/;
  if (extra !== undefined || !validId.test(id ?? "") || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString() !== date) {
    throw new InboxError("Invalid page cursor.");
  }
  return [date, id];
}

function audit(client: PoolClient, session: CompanySession, action: string, entity: string, id: string) {
  return client.query(`INSERT INTO callflow_audit_logs(tenant_id,actor_user_id,action,entity_type,entity_id)
    VALUES ($1,$2,$3,$4,$5)`, [session.tenantId, session.userId, action, entity, id]);
}

export async function manageLine(session: CompanySession, data: Record<string, unknown>) {
  const tenant = session.tenantId;
  if ("disconnectId" in data) {
    const id = param(data.disconnectId, uuidPattern, "number");
    return withTenantTransaction(tenant, async client => {
      const result = await client.query("UPDATE callflow_wa_numbers SET active=false WHERE tenant_id=$1 AND id=$2", [tenant,id]);
      if (!result.rowCount) throw new InboxError("Number not found.",404);
      await client.query("DELETE FROM callflow_wa_credentials WHERE tenant_id=$1 AND number_id=$2", [tenant,id]);
      await audit(client, session, "whatsapp.disconnect", "wa_number", id);
      return { id };
    });
  }
  const phone = param(data.phoneId, metaId, "Phone Number ID");
  const account = param(data.wabaId, metaId, "WhatsApp Business Account ID");
  const token = param(data.token, /^[\x21-\x7e]{16,4096}$/, "access token");
  const label = param(typeof data.label === "string" ? data.label.trim() : "", /^[^\x00-\x1f]{1,60}$/, "number label");
  const ciphertext = encryptToken(token, tenant, phone);
  const { displayPhone } = await connectCloud(account, phone, token);
  return withTenantTransaction(tenant, async client => {
    // Conflict with a different tenant must never reassign a business line.
    const row = (await client.query(`
      INSERT INTO callflow_wa_numbers AS n(tenant_id,phone_id,waba_id,label,display_phone)
      VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (phone_id) DO UPDATE SET label=excluded.label,display_phone=excluded.display_phone,
        active=true,connected_at=CASE WHEN n.active THEN n.connected_at ELSE now() END
        WHERE n.tenant_id=$1 AND n.waba_id=$3
      RETURNING id
    `, [tenant,phone,account,label,displayPhone])).rows[0];
    if (!row) throw new InboxError("This number cannot be linked to this account.",409);
    await client.query(`
      INSERT INTO callflow_wa_credentials(tenant_id,number_id,ciphertext) VALUES ($1,$2,$3)
      ON CONFLICT (number_id) DO UPDATE SET ciphertext=excluded.ciphertext
      WHERE callflow_wa_credentials.tenant_id=$1
    `, [tenant,row.id,ciphertext]);
    await audit(client,session,"whatsapp.connect","wa_number",row.id);
    return { id: row.id };
  });
}

const pending = `NOT EXISTS (SELECT 1 FROM callflow_wa_messages r
  WHERE r.tenant_id=t.tenant_id AND r.thread_id=t.id AND r.direction='out'
    AND r.sent_at>=t.inbound_at AND r.status IN ('accepted','sent','delivered','read'))`;
const threadFields = `t.id,t.number_id AS "numberId",t.name,t.customer,t.last_at AS "lastAt",
  (SELECT left(m.body,160) FROM callflow_wa_messages m WHERE m.tenant_id=t.tenant_id AND m.thread_id=t.id
    ORDER BY m.sent_at DESC,m.id DESC LIMIT 1) AS preview, ${pending} AS "needsReply"`;

export async function listInbox(session: CompanySession, params: URLSearchParams) {
  const tenant = session.tenantId;
  const number = params.get("numberId");
  if (number) param(number, uuidPattern, "number");
  const query = (params.get("q") || "").trim();
  if (query.length > 100 || query.includes("\0")) throw new InboxError("Invalid search.");
  const digits = /^\+?[\d\s()-]+$/.test(query) ? query.replace(/\D/g,"").replace(/^0(?=\d{10}$)/,"") : "";
  const [date, id] = cursor(params.get("cursor"), true);
  const manager = session.role === "company_manager";
  const canWrite = manager && (await billingAccess(tenant)).mode === "FULL";
  return withTenantTransaction(tenant, async client => {
    const numbers = (await client.query(`
      SELECT id,label,display_phone AS "displayPhone",active,
        CASE WHEN $2 THEN phone_id END AS "phoneId", CASE WHEN $2 THEN waba_id END AS "wabaId"
      FROM callflow_wa_numbers WHERE tenant_id=$1 ORDER BY active DESC,label,id`, [tenant,manager])).rows;
    const { rows } = await client.query(`
      SELECT ${threadFields} FROM callflow_wa_threads t
      WHERE t.tenant_id=$1 AND ($2::uuid IS NULL OR t.number_id=$2)
        AND ($3='' OR strpos(lower(t.name),lower($3))>0 OR ($4<>'' AND strpos(t.customer,$4)>0))
        AND ($5::timestamptz IS NULL OR (t.last_at,t.id)<($5,$6::uuid))
        ${params.get("needsReply")==="1" ? "AND "+pending : ""}
      ORDER BY t.last_at DESC,t.id DESC LIMIT 41
    `, [tenant,number || null,query,digits,date,id]);
    return { companyName:session.companyName,numbers,manager,canWrite,configured:cloudReady(),threads:rows.slice(0,40),
      nextCursor: rows.length > 40 ? rows[39].lastAt.toISOString()+"|"+rows[39].id : null };
  });
}

const stopped = `EXISTS (SELECT 1 FROM callflow_wa_threads o WHERE o.tenant_id=t.tenant_id
  AND o.customer=t.customer AND o.stopped) AS stopped`;
const replyWindowMs = 24*60*60*1000;
function blockReason(active: boolean, optOut: boolean, until: Date) {
  if (!active) return "This business number is disconnected.";
  if (optOut) return "This customer opted out. Replies are disabled.";
  if (!cloudReady()) return "WhatsApp is not configured. Contact your administrator.";
  if (Date.now() >= until.getTime()) return "The 24-hour reply window has closed. Wait for a new message or use an approved template in Meta.";
  return null;
}

export async function readThread(session: CompanySession, threadId: string, rawCursor: string | null) {
  param(threadId,uuidPattern,"conversation");
  const tenant = session.tenantId;
  const [date,id] = cursor(rawCursor,false);
  const access = session.role !== "company_manager" ? "Viewer access is read-only."
    : (await billingAccess(tenant)).mode === "FULL" ? null : "Subscription is read-only.";
  return withTenantTransaction(tenant,async client => {
    const row = (await client.query(`
      SELECT ${threadFields},t.inbound_at,n.active,${stopped}
      FROM callflow_wa_threads t JOIN callflow_wa_numbers n ON n.tenant_id=t.tenant_id AND n.id=t.number_id
      WHERE t.tenant_id=$1 AND t.id=$2`,[tenant,threadId])).rows[0];
    if (!row) throw new InboxError("Conversation not found.",404);
    const { inbound_at, active, stopped: blocked, ...thread } = row;
    const crm = await whatsappCrm(client,tenant,row.customer);
    const replyUntil = new Date(inbound_at.getTime()+replyWindowMs);
    const { rows } = await client.query(`
      SELECT m.id,m.direction,m.body,m.sent_at AS at,u.display_name AS author,
        CASE WHEN m.status='sending' AND m.sent_at < now()-interval '2 minutes' THEN 'unknown' ELSE m.status END AS status
      FROM callflow_wa_messages m
      LEFT JOIN callflow_memberships a ON a.tenant_id=m.tenant_id AND a.id=m.author_id
      LEFT JOIN callflow_users u ON u.id=a.user_id
      WHERE m.tenant_id=$1 AND m.thread_id=$2 AND ($3::timestamptz IS NULL OR (m.sent_at,m.id)<($3,$4::bigint))
      ORDER BY m.sent_at DESC,m.id DESC LIMIT 61
    `,[tenant,threadId,date,id]);
    return { thread,crm,replyUntil,replyBlocked: access || blockReason(active,blocked || crm.optedOut,replyUntil),
      messages: rows.slice(0,60).reverse(), nextCursor: rows.length>60 ? rows[59].at.toISOString()+"|"+rows[59].id : null };
  });
}

export async function reply(session: CompanySession, threadId: string, data: Record<string,unknown>) {
  param(threadId,uuidPattern,"conversation");
  const key = param(data.requestId, uuidPattern, "reply key");
  const text = typeof data.text === "string" ? data.text.trim() : "";
  if (!text || text.includes("\0") || [...text].length > 4096) throw new InboxError("Enter a reply of up to 4096 characters.");
  const tenant = session.tenantId;
  const reservation = await withTenantTransaction(tenant,async client => {
    const line = (await client.query(`
      SELECT t.number_id,t.customer,t.inbound_at,n.active,n.phone_id,c.ciphertext,${stopped}
      FROM callflow_wa_threads t JOIN callflow_wa_numbers n ON n.tenant_id=t.tenant_id AND n.id=t.number_id
      LEFT JOIN callflow_wa_credentials c ON c.tenant_id=n.tenant_id AND c.number_id=n.id
      WHERE t.tenant_id=$1 AND t.id=$2 FOR UPDATE OF n,t
    `,[tenant,threadId])).rows[0];
    if (!line) throw new InboxError("Conversation not found.",404);
    const previous = (await client.query(`
      SELECT body,status,thread_id,author_id FROM callflow_wa_messages WHERE tenant_id=$1 AND request_id=$2
    `,[tenant,key])).rows[0];
    if (previous) {
      if (previous.thread_id !== threadId || previous.body !== text || previous.author_id !== session.membershipId)
        throw new InboxError("Reply key already used.",409);
      return { existing: true as const, status:previous.status };
    }
    const crm = await whatsappCrm(client,tenant,line.customer);
    const reason = blockReason(line.active, line.stopped || crm.optedOut, new Date(line.inbound_at.getTime()+replyWindowMs));
    if (reason) throw new InboxError(reason,403);
    const token = decryptToken(line.ciphertext,tenant,line.phone_id);
    const recent = await client.query(`SELECT 1 FROM callflow_wa_messages WHERE tenant_id=$1 AND number_id=$2
      AND direction='out' AND sent_at>now()-interval '1 minute' OFFSET 59 LIMIT 1`, [tenant,line.number_id]);
    if (recent.rowCount) throw new InboxError("Too many replies on this line. Try again in one minute.",429);
    const message = (await client.query(`
      INSERT INTO callflow_wa_messages(tenant_id,number_id,thread_id,direction,request_id,author_id,body,status)
      VALUES ($1,$2,$3,'out',$4,$5,$6,'sending') RETURNING id,sent_at
    `, [tenant,line.number_id,threadId,key,session.membershipId,text])).rows[0];
    await client.query("UPDATE callflow_wa_threads SET last_at=greatest(last_at,$3) WHERE tenant_id=$1 AND id=$2",[tenant,threadId,message.sent_at]);
    await audit(client,session,"whatsapp.reply","wa_message",message.id);
    return { existing:false as const, token, phone:line.phone_id, customer:line.customer };
  });
  if (reservation.existing) return { status:reservation.status };

  // No database transaction spans an external call. Do not resend an uncertain POST.
  let providerId: string | null = null;
  let outcome = "accepted";
  try {
    providerId = await sendText(reservation.phone,reservation.token,reservation.customer,text,key);
  } catch (error) {
    outcome = error instanceof CloudError && !error.uncertain ? "failed" : "unknown";
  }
  return withTenantTransaction(tenant,async client => {
    const result = await client.query(`
      UPDATE callflow_wa_messages SET provider_id=coalesce(provider_id,$3),
        status=CASE WHEN status='sending' THEN $4 ELSE status END
      WHERE tenant_id=$1 AND request_id=$2 RETURNING status
    `,[tenant,key,providerId,outcome]);
    return { status:result.rows[0]?.status ?? "unknown" };
  });
}
