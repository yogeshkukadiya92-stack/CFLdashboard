# Mobile web app

The dashboard uses the same account and live data on desktop and mobile. No separate Android/iPhone application is required.

## Open or install

1. Open your deployed **HTTPS** dashboard URL on your phone.
2. Sign in with the usual admin or sales account.
3. Android Chrome: use the **Install** suggestion when offered, or the browser menu → **Add to Home screen / Install app**.
4. iPhone Safari: **Share → Add to Home Screen → Open as Web App → Add** (wording depends on iOS version).

The installed icon opens a standalone window. Install prompts depend on browser support; ordinary browser use always works. Installation does not bypass sign-in or permissions.

## Phone navigation

- Admin: Dashboard, Sales, Workshops, and **More**.
- Sales: only permitted Today, Tasks, Sessions or Analytics destinations, plus **More**.
- More opens the full permitted navigation menu. Tap outside, use the close button, or press Escape to close it.
- Use the header search button to find any permitted page.
- Forms and filters stack on small screens. CRM Today keeps lead identity above a two-column action grid.
- Wide tables retain all fields: swipe **inside the table** to reach other columns. Export actions are unchanged.
- Bottom navigation leaves room for the device home indicator; dialogs scroll independently so save/close actions remain reachable.

## Connectivity and privacy

An internet connection is required for live data and server saves. A connection warning appears when the device goes offline. Reconnect before saving; the install feature does not queue or replay writes.

The service worker caches **only `/offline.html`**, a generic reconnect notice. It does not cache authenticated pages, API responses or third-party requests. Existing application-managed local storage and draft behavior is unchanged. Sign-out and server permissions remain authoritative.

## Development checks

```sh
npm ci
npm run dev -- --hostname 127.0.0.1 --port 3107
# In a second terminal:
npx playwright install chromium
npm run test:mobile
node --experimental-strip-types --test tests/mobile-app.test.ts
npm run typecheck
npm run build
```

`test:mobile` accepts `MOBILE_TEST_URL` (localhost only), `MOBILE_TEST_OUTPUT`, `CHROME_PATH`, and local `ADMIN_EMAIL` / `ADMIN_PASSWORD` overrides. It uses a separate browser context, exercises navigation destinations at 320/390/768/1440px, and saves screenshots and a JSON report in the OS temporary directory. Populated CRM checks use intercepted fixture responses, not production records. Public-form checks without configured workshops cover only missing-link/error surfaces, not live registration/payment submission.

Also check on a physical iPhone and Android phone after deployment: safe areas, keyboard-open note/date inputs, table swiping, install/standalone launch and sign-out. Desktop browser checks do not replace this device validation.

### Known baseline test failures

The existing full `test:crm` suite has 12 failures on the unchanged `fa62b65` main baseline as well: six attendance test-harness dependency failures, two builder normalization expectations, two live-state cache expectations, one medical-booking status expectation and the missing `server-only` package in the Supabase-auth test. These are not repaired as part of the mobile layout change. The new worker privacy tests and existing CRM search tests pass independently.
