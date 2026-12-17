import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type ReactElement } from 'react';
import { unpackTagDashboard } from "../lib/tag-dashboard-wire.ts";
import ts from 'typescript';

// Execute the actual page with controlled hooks/network: a reopened tab has
// empty client memory and must wait for the HTTP-only session to be checked.
function portal(fetcher: typeof fetch) {
  const require = createRequire(import.meta.url);
  const hooks: unknown[] = [];
  let cursor = 0;
  let effect: (() => void) | undefined;
  let interval: (() => void) | undefined;
  let dashboardProps: { busy: boolean; onRefresh: () => void; onLogout: () => void } | undefined;
  const react = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = initial;
      return [hooks[index], (value: unknown) => { hooks[index] = value; }];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = { current: initial };
      return hooks[index];
    },
    useEffect(callback: () => void) { effect ??= callback; },
  };
  const modules: Record<string, unknown> = {
    react,
    "@/lib/tag-dashboard-wire": { unpackTagDashboard },
    '@/components/tag-dashboard': { TagDashboard: (props: typeof dashboardProps) => { dashboardProps = props; return createElement('p', null, 'Dashboard ready'); } },
    '@/components/tag-dashboard.module.css': { default: { loginForm: '' } },
  };
  const source = ts.transpileModule(readFileSync(new URL('../app/tag-login/page.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const page = {} as { default: () => ReactElement };
  new Function('require', 'exports', 'fetch', 'window', 'document', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'navigator', source)(
    (name: string) => name in modules ? modules[name] : require(name), page, fetcher,
    { location: { search: '' } },
    { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    (callback: () => void) => { interval = callback; return 1; }, () => {}, () => 1, () => {}, { onLine: true },
  );
  return {
    render() { cursor = 0; return renderToStaticMarkup(page.default()); },
    mount() { effect!(); },
    poll() { interval!(); },
    props() { return dashboardProps!; },
  };
}
const tick = () => new Promise(resolve => setImmediate(resolve));

test('reopening restores a valid session without displaying or submitting credentials', async () => {
  let finish!: (response: Response) => void;
  let calls = 0;
  const p = portal(async (_input, init) => {
    calls++;
    assert.equal(init?.method, 'GET');
    assert.equal(init?.credentials, 'same-origin');
    return new Promise<Response>(resolve => { finish = resolve; });
  });
  assert.match(p.render(), /Restoring your saved sign-in/);
  assert.doesNotMatch(p.render(), /name="password"|Workshop Tag Login/);
  p.mount();
  assert.doesNotMatch(p.render(), /name="password"/);
  finish(Response.json({ monitoring: {}, tables: {} }));
  await tick();
  assert.match(p.render(), /Dashboard ready/);
  assert.equal(calls, 1, 'restore must never submit login credentials');
});

test('connection failures keep the saved-login restore screen; only confirmed 401 shows login', async () => {
  const offline = portal(async () => { throw Error('offline'); });
  offline.render(); offline.mount(); await tick();
  assert.match(offline.render(), /Try again/);
  assert.doesNotMatch(offline.render(), /name="password"/);
  const unavailable = portal(async () => Response.json({ error: 'Unavailable' }, { status: 503 }));
  unavailable.render(); unavailable.mount(); await tick();
  assert.match(unavailable.render(), /Try again/);
  assert.doesNotMatch(unavailable.render(), /name="password"/);
  const signedOut = portal(async () => Response.json({ error: 'Expired' }, { status: 401 }));
  signedOut.render(); signedOut.mount(); await tick();
  assert.match(signedOut.render(), /Workshop Tag Login/);
  assert.match(signedOut.render(), /name="password"/);
});

test('installed app launch and old login shortcuts resume Tag sessions without granting admin access', async () => {
  const require = createRequire(import.meta.url);
  let admin = false;
  let salesperson = false;
  const modules: Record<string, unknown> = {
    'next/server': { NextResponse: {
      next: () => new Response(null, { headers: { 'x-test-next': 'yes' } }),
      redirect: (url: URL) => new Response(null, { status: 307, headers: { Location: url.href } }),
      json: (body: unknown, options: ResponseInit) => Response.json(body, options),
    } },
    '@/lib/auth': { AUTH_COOKIE_NAME: 'admin', verifyAuthToken: async () => admin },
    '@/lib/sales-session': { SALES_SESSION_COOKIE: 'sales', readSalesSession: async () => salesperson ? { permissions: ['crm_today'] } : null },
    '@/lib/sales-permissions': { permissionForPath: () => undefined },
  };
  const source = ts.transpileModule(readFileSync(new URL('../proxy.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const proxy = {} as { proxy: (req: unknown) => Promise<Response> };
  new Function('require', 'exports', source)((name: string) => name in modules ? modules[name] : require(name), proxy);
  const request = (path: string, tagCookie = true) => {
    const url = new URL(path, 'https://example.test');
    return proxy.proxy({ url: url.href, nextUrl: url, cookies: { get: (name: string) => name === 'cfl_tag_session' && tagCookie ? { value: 'saved-device-session' } : undefined } });
  };
  for (const path of ['/', '/login', '/login?next=%2F']) {
    const response = await request(path);
    assert.equal(response.headers.get('location'), 'https://example.test/tag-login');
    assert.match(response.headers.get('cache-control')!, /no-store/);
  }
  assert.equal((await request('/tag-login')).headers.get('x-test-next'), 'yes');
  assert.equal((await request('/api/state')).status, 401, 'a Tag cookie must not grant admin API access');
  assert.equal(new URL((await request('/', false)).headers.get('location')!).pathname, '/login');
  assert.equal((await request('/login?next=%2Fsettings')).headers.get('x-test-next'), 'yes', 'explicit admin destinations remain available');
  admin = true;
  assert.equal((await request('/login')).headers.get('location'), 'https://example.test/');
  salesperson = true; admin = false;
  assert.equal((await request('/')).headers.get('location'), 'https://example.test/crm/today');
});


test('background sync stays quiet, coalesces requests and preserves the dashboard on failure', async (t) => {
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  let calls = 0;
  let finish!: (response: Response) => void;
  const p = portal(async () => {
    calls++;
    if (calls === 1) return Response.json({ monitoring: {}, tables: {} });
    return new Promise<Response>(resolve => { finish = resolve; });
  });
  p.render(); p.mount(); await tick(); p.render();
  assert.equal(p.props().busy, false);
  p.poll(); assert.equal(calls, 1, 'recently checked data must not reload');
  now += 61_000;
  p.poll(); p.render();
  assert.equal(calls, 2);
  assert.equal(p.props().busy, false, 'background requests must not disable controls');
  p.poll(); assert.equal(calls, 2, 'only one sync request at a time');
  finish(Response.json({ error: 'Unavailable' }, { status: 503 })); await tick();
  assert.match(p.render(), /Dashboard ready/);
});

test('signed-out users are never polled back into a loading screen', async () => {
  let calls = 0;
  const p = portal(async () => { calls++; return Response.json({}, { status: 401 }); });
  p.render(); p.mount(); await tick();
  p.poll(); await tick();
  assert.equal(calls, 1);
  assert.match(p.render(), /Workshop Tag Login/);
});
