// Only called under the migration lock. Never adopt an existing tenant, add
// members to it, reset a password, or import any CRM data on startup.
export async function provisionWhatsAppPilot(client, passwordHash) {
  if (!passwordHash) return;
  if (!/^scrypt:[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) throw Error("Invalid pilot password hash");
  const slug = "callflow-whatsapp-test";
  const email = "whatsapp-pilot@example.invalid";
  await client.query("BEGIN");
  try {
    const existing = await client.query("SELECT 1 FROM callflow_companies WHERE slug=$1", [slug]);
    if (!existing.rowCount) {
      const company = await client.query(
        "INSERT INTO callflow_companies(name,slug) VALUES ('WhatsApp Test',$1) RETURNING id", [slug]);
      const tenant = company.rows[0].id;
      await client.query("SELECT set_config('callflow.tenant_id',$1,true)", [tenant]);
      const manager = await client.query(
        "INSERT INTO callflow_users(display_name,email_normalized,password_hash) VALUES ('Test Manager',$1,$2) RETURNING id",
        [email,passwordHash]);
      await client.query("INSERT INTO callflow_memberships(tenant_id,user_id,role) VALUES ($1,$2,'company_manager')",
        [tenant, manager.rows[0].id]);
      await client.query("INSERT INTO callflow_company_settings(tenant_id) VALUES ($1)", [tenant]);
      await client.query("INSERT INTO callflow_billing_profiles(tenant_id,billing_mode,status) VALUES ($1,'manual','manual_active')", [tenant]);
      await client.query("INSERT INTO callflow_audit_logs(tenant_id,action,entity_type,entity_id) VALUES ($1,'whatsapp.pilot_created','company',$1::uuid::text)",[tenant]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
