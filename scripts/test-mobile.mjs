import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

// Run against an isolated local dev server, never against customer production data.
const baseURL = process.env.MOBILE_TEST_URL || "http://127.0.0.1:3107";
assert.ok(["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname), "Use a local test server");
const output = process.env.MOBILE_TEST_OUTPUT || join(tmpdir(), "opencode", "cfl-mobile-qa-results");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
});
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
const failures = [];
const results = [];
const page = await context.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
// Third-party tracking is unrelated to the local layout check.
await context.route("**/connect.facebook.net/**", (route) => route.abort());

try {
  const response = await context.request.post(`${baseURL}/api/auth/login`, {
    data: { email: process.env.ADMIN_EMAIL || "coachforlife107@gmail.com", password: process.env.ADMIN_PASSWORD || "CFL12345" }
  });
  assert.equal(response.status(), 200, "Local admin sign-in");
  const shell = await readFile(new URL("../components/admin-platform-shell.tsx", import.meta.url), "utf8");
  const paths = [...new Set(["/", ...Array.from(shell.matchAll(/href: "(\/[^"]*)"/g), (match) => match[1]),
    "/workshop-scheduling-admin", "/settings/profile", "/settings/sales-access", "/settings/tag-features",
    "/settings/course-enrollment", "/settings/callflow-content", "/crm/call-history-import", "/workflows/studio"
  ])];
  for (const path of paths) {
    errors.length = 0;
    try {
      await page.goto(`${baseURL}${path}`, { waitUntil: "load", timeout: 60000 });
      await page.locator("main").waitFor();
      if (path !== "/workflows/studio") await page.getByRole("button", { name: "Logout", exact: true }).waitFor();
      await page.waitForTimeout(350);
      for (const width of [320, 390, 768, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(60);
        const layout = await page.evaluate(() => {
          const width = innerWidth;
          const offenders = Array.from(document.querySelectorAll("main input, main select, main button, main section, main header, main label, main h1, main h2, main h3, .cfl-page-content > *")).filter((element) => {
            if (!element.getClientRects().length || element.closest("[inert], table, #app-sidebar")) return false;
            const rect = element.getBoundingClientRect();
            if (rect.width === 0 || (rect.left >= -1 && rect.right <= width + 1)) return false;
            // Wide content is allowed only inside an intentional horizontal scroller.
            for (let parent = element.parentElement; parent && parent.tagName !== "MAIN"; parent = parent.parentElement) {
              if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX) && parent.scrollWidth > parent.clientWidth) return false;
            }
            return true;
          }).map((element) => ({ tag: element.tagName, text: (element.textContent || element.getAttribute("placeholder") || "").trim().slice(0, 80), class: element.className }));
          return { width, pageWidth: document.documentElement.scrollWidth, offenders };
        });
        const ok = layout.pageWidth <= width + 1 && !layout.offenders.length;
        results.push({ path, width, ok, ...(!ok ? { layout } : {}) });
        if (!ok) failures.push(`${path} at ${width}px: ${JSON.stringify(layout.offenders.slice(0, 4))}`);
        if (width === 390 && ["/", "/crm/today", "/leads", "/manage-client", "/workshop-master", "/form-builder", "/reports/daily-report", "/settings", "/workflows/studio"].includes(path)) {
          await page.screenshot({ path: `${output}/${path.replaceAll("/", "-") || "dashboard"}-390.png`, fullPage: true });
        }
      }
      if (errors.length) failures.push(`${path}: ${errors.join("; ")}`);
    } catch (error) {
      failures.push(`${path}: ${error.message}`);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${baseURL}/crm/today`, { waitUntil: "load" });
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await page.getByRole("dialog", { name: "Navigation menu" }).waitFor();
  assert.equal(await page.locator("#main-content").evaluate((element) => element.inert), true);
  assert.equal(await page.locator("#app-sidebar").evaluate((element) => element.contains(document.activeElement)), true);
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.locator("#app-sidebar").evaluate((element) => element.contains(document.activeElement)), true, "Drawer traps focus");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("button", { name: "Toggle sidebar" }).getAttribute("aria-expanded"), "false");
  assert.equal(await page.locator("#main-content").evaluate((element) => element.inert), false);
  assert.equal(await page.getByRole("button", { name: "Toggle sidebar" }).evaluate((element) => element === document.activeElement), true, "Restores opening focus");
  await page.getByRole("button", { name: "Search pages and workflows" }).click();
  await page.locator("input[placeholder='Search pages, reports, workflows...']:visible").fill("workshop");
  await page.keyboard.press("Enter");
  await page.waitForURL("**/workshop-master");
  const manifest = await context.request.get(`${baseURL}/manifest.webmanifest`);
  assert.equal(manifest.status(), 200);
  assert.equal((await manifest.json()).display, "standalone");
  for (const asset of ["/sw.js", "/offline.html", "/icons/app-192.png", "/icons/app-512.png", "/icons/app-maskable.png", "/icons/apple-touch-icon.png"]) {
    assert.equal((await context.request.get(`${baseURL}${asset}`)).status(), 200, asset);
  }
  // Exercise populated mobile cards and a real profile without writing records.
  const fixtureLeads = [
    { id: "mobile-qa-1", name: "જયેશ પટેલ — Mobile layout verification with a long customer name", mobile: "9876543210", email: "a-long-customer-email-for-layout-verification@example.com", city: "Ahmedabad", interest: "Business leadership workshop", stage: "New Leads", source: "Manual", createdAt: new Date().toISOString(), priority: "Hot", score: 80, notes: [], callHistory: [], tags: [], followUps: [], revenuePotential: 10000 },
    { id: "mobile-qa-2", name: "Meera Shah", mobile: "9876543211", city: "Surat", stage: "Contacted", source: "Referral", createdAt: new Date().toISOString(), notes: [], callHistory: [], tags: [], followUps: [], score: 30 }
  ];
  await context.route("**/api/state?scope=crm-today", (route) => route.fulfill({ json: { dbEnabled: true, leads: fixtureLeads } }));
  await page.evaluate(() => sessionStorage.removeItem("cfl_crm_dashboard_v1"));
  await page.goto(`${baseURL}/crm/today`, { waitUntil: "load" });
  await page.locator(".crm-lead-row").first().waitFor();
  assert.equal(await page.locator(".crm-lead-row").count(), 2);
  await page.getByLabel("Search by name or mobile", { exact: true }).fill("Meera");
  assert.equal(await page.locator(".crm-lead-row").count(), 1);
  await page.getByLabel("Search by name or mobile", { exact: true }).fill("");
  await page.screenshot({ path: `${output}/crm-populated-390.png`, fullPage: true });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 667 });
    assert.ok(await page.locator(".crm-lead-row").first().evaluate((row) =>
      Array.from(row.querySelectorAll("a, button")).every((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44;
      })), `Lead card touch targets fit at ${width}px`);
  }
  await page.locator(".crm-lead-row").first().getByRole("button", { name: "Add note", exact: true }).click();
  const note = page.getByRole("dialog", { name: "Add note", exact: true });
  await note.waitFor();
  await page.getByRole("button", { name: "Save note", exact: true }).scrollIntoViewIfNeeded();
  assert.ok(await page.getByRole("button", { name: "Save note", exact: true }).evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight), "Note save action remains reachable");
  await page.getByRole("button", { name: "Close note", exact: true }).click();
  await page.goto(`${baseURL}/crm/leads/mobile-qa-1`, { waitUntil: "load" });
  await page.getByRole("heading", { name: fixtureLeads[0].name, exact: true }).first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Long lead profile fits");
  await page.screenshot({ path: `${output}/lead-profile-320.png`, fullPage: true });
  await context.setOffline(true);
  await page.getByText("You're offline. Reconnect before saving changes or refreshing data.", { exact: true }).waitFor();
  await context.setOffline(false);
  // Restricted viewers must not receive admin-only bottom links or menu items.
  await context.route("**/api/auth/me", (route) => route.fulfill({ json: { role: "sales", name: "QA Sales", permissions: ["follow_ups"] } }));
  await page.goto(`${baseURL}/crm/follow-ups`, { waitUntil: "load" });
  await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link", { name: "Tasks", exact: true }).waitFor();
  assert.equal(await page.getByRole("navigation", { name: "Mobile navigation" }).getByRole("link").count(), 1);
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  assert.equal(await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Workshop Master", exact: true }).count(), 0);
  await page.keyboard.press("Escape");
  // Public sign-in/error surfaces are also checked at the smallest supported width.
  const anonymous = await browser.newContext({ viewport: { width: 320, height: 667 }, serviceWorkers: "block" });
  const publicPage = await anonymous.newPage();
  for (const path of ["/login", "/sales-login", "/attendance-team/login", "/attendance/missing-mobile-qa", "/register/missing-mobile-qa", "/response-view/missing-mobile-qa"]) {
    await publicPage.goto(`${baseURL}${path}`, { waitUntil: "load" });
    await publicPage.locator("main").waitFor();
    assert.ok(await publicPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} fits 320px`);
  }
  await anonymous.close();
  const installContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await installContext.request.post(`${baseURL}/api/auth/login`, {
    data: { email: process.env.ADMIN_EMAIL || "coachforlife107@gmail.com", password: process.env.ADMIN_PASSWORD || "CFL12345" }
  });
  const appPage = await installContext.newPage();
  await appPage.goto(`${baseURL}/crm/today`, { waitUntil: "load" });
  await appPage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 15000 });
  const cachedPaths = await appPage.evaluate(async () => {
    const paths = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      paths.push(...(await cache.keys()).map((request) => new URL(request.url).pathname));
    }
    return paths;
  });
  assert.deepEqual(cachedPaths, ["/offline.html"], "Only public offline notice is stored by the worker");
  await installContext.setOffline(true);
  await appPage.goto(`${baseURL}/crm/today?mobile-offline-check=1`, { waitUntil: "load" });
  await appPage.getByRole("heading", { name: "You're offline", exact: true }).waitFor();
  await appPage.screenshot({ path: `${output}/offline-390.png` });
  await installContext.setOffline(false);
  await appPage.getByRole("link", { name: "Try again", exact: true }).click();
  await appPage.getByRole("heading", { name: "Today", exact: true }).waitFor();
  await installContext.close();
  console.log("Passed: drawer focus/restore, mobile page search, populated lead search/cards, note scrolling, lead profile, offline banner, restricted sales navigation, public surfaces, manifest and icons.");
} catch (error) {
  failures.push(error.stack);
} finally {
  await writeFile(`${output}/results.json`, JSON.stringify({ results, failures }, null, 2));
  await browser.close();
}
console.log(`${results.filter((result) => result.ok).length}/${results.length} responsive route/viewport checks passed.`);
console.log(`Evidence: ${output}`);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
