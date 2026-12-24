# Company WhatsApp inbox rollout

`/company/whatsapp` shows new Cloud API messages and text replies sent here. It cannot import personal chats, earlier history or replies from other tools. Attachments appear as labels with available captions or filenames. Media files are never downloaded. Customers must have a numeric international phone identifier.

## Prepare staging

Use a Meta test number and an isolated test company first. Use a dedicated Meta app and separate credentials for testing. Back up PostgreSQL and verify restoration. From the dashboard checkout run `node scripts/migrate-callflow-platform.mjs` with the intended `DATABASE_URL`. Confirm migrations `013_whatsapp_inbox.sql` and `014_company_login_limits.sql` applied. The Supabase deployment runs migrations on startup. Use a non-superuser runtime role without `BYPASSRLS`.

Set these server-only variables on every replica through your secret manager.

| Variable | Value |
| --- | --- |
| `CALLFLOW_WA_APP_ID` | Numeric ID of the shared Meta app with WhatsApp enabled |
| `CALLFLOW_WA_APP_SECRET` | App secret for webhook signatures and Graph requests |
| `CALLFLOW_WA_VERIFY_TOKEN` | Independent random verification string shared with Meta |
| `CALLFLOW_WA_GRAPH_VERSION` | Supported version pinned in `vNN.N` format, no default |
| `CALLFLOW_WA_ENCRYPTION_KEY` | Independent 32-byte key, standard padded base64. Generate once with `openssl rand -base64 32` in a private environment |

In [Meta webhook settings](https://developers.facebook.com/docs/graph-api/webhooks/getting-started), verify `https://<dashboard-host>/api/company/whatsapp/webhook` using the verification token. Subscribe to the **messages** field of the WhatsApp Business Account (WABA). Allow public GET and POST on that callback. Preserve raw bytes and `X-Hub-Signature-256` through proxies. Keep the legacy registration callback unchanged.

Company sign-in and all company mutations use the dedicated `CALLFLOW_COMPANY_ORIGIN` (defaults to `https://dashboard.coachforlife.in` in production). Set this explicitly to the HTTPS origin on other deployments. The legacy registration application may use a separate public URL.

## Test company

Set `CALLFLOW_WA_PILOT_MANAGER_HASH` only during first provision. This is the standard scrypt hash from `lib/owner-crypto.ts` of a new randomly generated password. Supply the hash at runtime and store the password separately with the operator. Disable this variable on preview builds and remove it after provisioning. Never put passwords or hashes in version control.

The migration runner uses its existing advisory lock and creates one empty WhatsApp Test company and one local manager, `whatsapp-pilot@example.invalid`. It never attaches a user to an existing company, modifies an existing account or resets a password. Verify access at `/company/login`. A duplicate identity aborts the pilot transaction without interrupting the existing service. No paid plan is created. Company viewer/manager sign-in requires exactly one active membership in these roles with an independent password. Mobile users remain separate. Test with a dedicated test WABA only. The connector verifies Meta account ownership and scope but cannot infer if the operator selected a production line.

## Connect each number

1. Confirm client authorization, costs, retention and staff access. For external businesses check [Tech Provider verification](https://developers.facebook.com/docs/development/release/tech-providers/), [App Review and Advanced Access](https://developers.facebook.com/docs/whatsapp/solution-providers/app-review/sample-submission).
2. The authorized Meta administrator registers the business phone and grants the shared app access to the client's WABA. Provision a client-specific system-user or business integration token issued for **this app** with [both permissions](https://www.postman.com/meta/whatsapp-business-platform/collection/wlk6lh4/whatsapp-cloud-api), `whatsapp_business_management` and `whatsapp_business_messaging`. Never distribute cross-client credentials. Use temporary tokens only for the isolated Meta test line.
3. A company manager with full subscription access opens **Manage numbers**, enters a label, WABA ID, Phone Number ID and token, then selects **Connect number**. Repeat per line. This manual flow cannot grant Meta access, run Embedded Signup or accept another app's token. Connecting [subscribes the entire WABA](https://www.postman.com/meta/whatsapp-business-platform/request/26gui66/subscribe-to-a-waba). Only mapped active lines are ingested.

## Validate before expansion

Use test accounts first, then one consenting pilot company. Record results without customer data.

- Test two companies and multiple lines with the same customer. Confirm separate threads, correct sender, cross-company isolation and read-only viewer access. Both roles see all company chats. Recent calls require a unique CRM match.
- Verify inbound text, actual reply receipt, status updates, duplicate events and invalid-signature rejection. Test the 24-hour window after the latest customer message. Templates are unavailable here. Verify CRM opt-outs and test STOP last with a disposable contact. Recognized STOP blocks replies across the company.
- Test token revocation, disconnect, reconnect and read-only billing. Inactive companies, disconnected lines and read-only subscriptions skip new events without backfill.

## Troubleshoot and recover

| Symptom | Action |
| --- | --- |
| Missing messages | Check the callback, messages field, WABA subscription, active line and billing. HTTP 200 can include ignored events. Check secret and raw bytes for 403, the 3 MiB limit for 413, and configuration or PostgreSQL for 503. |
| Connection denied | Check app ID, expiry, scopes, asset grants and WABA membership. A disconnected phone ID stays reserved to its company and WABA. |
| Reply stalled | `accepted` confirms Meta acknowledgement only. A timeout or send pending over two minutes can appear as `unknown`. Wait for signed status updates and reconcile before retrying. A new request ID can duplicate the reply. |

**Privacy.** Monitor counts, latency, unknown sends and token expiry. Disable inbound and outbound URL and query logging, including proxies, traces and error reports. Verification and token inspection use sensitive query parameters. Exclude headers, payloads, session recordings, phone numbers and message text. Protect plaintext chat data and backups. Establish authorized export, deletion and retention procedures before launch.

**Rotation.** Use **Update** with a replacement token. Verify delivery before revoking the old token in Meta. Escrow encryption keys separately from backups and test recovery. Only one key is supported. Pause sends, back up, deploy the new key everywhere and re-enter credentials for every line before resuming. Retain old keys securely for backup recovery.

**Removal and rollback.** Stop sends and reconcile pending replies. Disconnect affected lines while manager access is available. This deletes local credentials and preserves history. Revoke unused Meta access. Remove the WABA subscription only if no other line depends on it. For rollback, restore the prior dashboard, retain the additive schema and document missed events.
