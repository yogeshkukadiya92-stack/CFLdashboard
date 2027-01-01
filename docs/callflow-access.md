# CallFlow team access

The CFL master signs in at /callflow-admin. The shared team request form lives at /callflow-join. Team signup via the Android app uses the same POST /api/callflow/signup. Existing personal accounts and legacy CFL logins stay separate. Verify the applicant independently before approval. A submitted mobile number is not proof of identity.

Create a company, then create a login or review a pending request. Salespeople sign in on Android. Managers use /company/login on the web. Suspending a membership revokes online sessions. A disconnected handset can retain access until its offline lease expires. No automatic charges or subscriptions are created.

## Adding a dashboard salesperson

In **Sales Person**, enter the person's Indian mobile number. The owner can enter ten digits or include the country code (+91 or 91) or national prefix (0). The same ten digits identify the login in both systems.

- **New number** — Set a 10–128 character password. Saving creates a salesperson in the dedicated **CFL Dashboard** company in CallFlow Admin and links the dashboard profile in the same transaction. The company is created on first use, with the standard manual team settings. No paid subscription is created.
- **Pending mobile signup** — Independently verify the applicant, then select the approval checkbox. Saving approves that specific request and preserves the password chosen at signup.
- **Existing active team salesperson** — Verify the displayed person and company before linking. The login, password and company stay intact. The app receives both their team leads and their assigned dashboard leads on the next sync. Calls without a dashboard lead stay in the existing workspace.
- **Already on the dashboard** — Edit the existing profile. A linked number is locked to avoid transferring leads to a different account. Existing legacy logins keep their current behavior unless the owner explicitly links a matching CallFlow account.

A manager, personal email account, suspended membership or ambiguous match cannot be linked through this flow. Resolve conflicts in CallFlow Admin first. Deactivating or deleting a dashboard-created profile suspends its managed membership. For a previously existing team login, removing dashboard access leaves the original team membership intact.

The owner-only sales endpoint checks the current phone again on save. The private sales login record stores the CallFlow user, company and membership IDs. Both mobile sync and web login check that relationship against the current membership. The dashboard stores no second password for a linked account. Assignment continues to use the dashboard salesperson ID, with a unique-name fallback for old leads.

This flow uses the existing CallFlow platform migrations through 015 and the same database as the CRM. For the integration test, use a dedicated empty local database named `cfl_link_test`, run `node scripts/migrate-callflow-platform.mjs` with its `DATABASE_URL`, then set `SALES_LINK_TEST_DATABASE_URL` to that local URL and run `node --experimental-strip-types --test tests/sales-provisioning.test.ts tests/callflow-linked-sync.test.ts`.

## Dashboard grants

Set the same random 32-byte unpadded base64url CALLFLOW_DASHBOARD_KEY in both server runtimes, outside build arguments and client environments. The PT preview service verifies the gym owner. In Dashboards, select PT Workspace, paste the destination UUID copied from Gym CRM and choose a source. The existing CFL sales CRM is separate from new companies and requires explicit consent. Timeline access is optional. No automatic import or write-back is enabled.

For another dashboard, select Other dashboard. Keep the one-time key on the receiving server only. POST /api/callflow/dashboard with JSON and the bearer token. Supply dashboard "external", workspaceId from the saved connection details and action "status". For action "preview", also pass from and to as YYYY-MM-DD and includeTimeline as a boolean. Reports use inclusive India dates (max 367 days), up to 50,000 records and 16 MB. Use the source tenantId and stable externalId as a deduplication key. Keep imports under operator control. A revoked connection stops future requests and retains previously imported data. Disconnect and issue a fresh grant if a key is lost.

The owner activity log tracks access changes and successful report reads. Credentials and call content are excluded. Dashboard grants authorize company-wide reporting. Separate sources require separate destination IDs.

## Deployment and verification

Apply migrations 015 and 016 with scripts/migrate-callflow-platform.mjs. The production Supabase deployment runs it at startup. Roll back using the prior web images if needed. Keep the additive tables intact. Disconnect grants before disabling integrations.

Use a disposable database for tests. Set CALLFLOW_TEAM_TEST_DATABASE_URL to its migrated local URL and run node --experimental-strip-types --test --test-concurrency=1 tests/team-access.test.ts tests/dashboard-links.test.ts. Do not run fixture tests against a shared server.
