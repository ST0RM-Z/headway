import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page, type Route } from '@playwright/test';

const { PNG } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle') as { PNG: { sync: { read: (b: Buffer) => { width: number; height: number; data: Buffer } } } };
/** A map style with no tiles, so the map draws offline and only our own line and dots show. */
const BLANK_STYLE = JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9efe9' } }] });
const countColour = (png: { width: number; height: number; data: Buffer }, rgb: number[], tol: number): number => {
  let n = 0;
  for (let i = 0; i < png.data.length; i += 4) if (Math.abs(png.data[i]! - rgb[0]!) < tol && Math.abs(png.data[i + 1]! - rgb[1]!) < tol && Math.abs(png.data[i + 2]! - rgb[2]!) < tol) n++;
  return n;
};

// These run against the demo schedule (36 made-up stops). They check the journeys that matter most.

// Tests must never write to the real database. Every test starts with the backend answering "ok, nothing";
// a test that cares about a call registers its own, more specific, route afterwards (the last one registered wins).
const fakeBackend = (route: Route): Promise<void> => route.fulfill(route.request().url().includes('/rpc/') ? { status: 200, contentType: 'application/json', body: '[]' } : { status: 201, body: '' });
test.beforeEach(async ({ page }) => {
  await page.route('**/*.supabase.co/**', fakeBackend);
  // Most tests are not about the one-time location question; the tests of that question use their own context.
  await page.addInitScript(() => { try { localStorage.setItem('headway.locask', '1'); } catch { /* private mode */ } });
});

test('home loads with the brand and the three tabs', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'headway' })).toBeVisible();
  for (const tab of ['Nearby', 'Go', 'Lines']) await expect(page.getByRole('link', { name: tab })).toBeVisible();
});

test('typing a stop name shows it straight away', async ({ page }) => {
  await page.goto('/');
  await page.getByPlaceholder('Where to?').fill('nav');
  await expect(page.locator('.results')).toContainText('Navrangpura');
});

test('a trip between two stops gets a plan', async ({ page }) => {
  await page.goto('/#/go');
  const from = page.getByPlaceholder('From: place, address or stop');
  const to = page.getByPlaceholder('To: place, address or stop');
  await from.fill('Navrangpura');
  await page.locator('.picker li[role=option]').first().click();
  await to.fill('Maninagar');
  await page.locator('.picker li[role=option]').first().click();
  await page.getByRole('button', { name: /find|plan|go/i }).first().click();
  await expect(page).toHaveURL(/#\/trip/);
  await expect(page.locator('body')).toContainText(/min/);
});

test('the About page says what we collect', async ({ page }) => {
  await page.goto('/#/about');
  await expect(page.getByText('What we collect')).toBeVisible();
});

test('works offline after the first visit', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active != null, null, { timeout: 15_000 });
  await page.waitForTimeout(2000); // let the precache finish
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.offnote')).toBeVisible();
  await page.getByPlaceholder('Where to?').fill('nav');
  await expect(page.locator('.results')).toContainText('Navrangpura');
});

test('tap a bus, pick where to get off, press Go', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  const sent: string[] = [];
  // Never talk to the real database from a test.
  await page.route('**/api.open-meteo.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.route('**/rest/v1/**', (route) => { if (route.request().method() === 'POST' && route.request().url().includes('/ride_reports')) sent.push(route.request().postData() ?? ''); return route.fulfill(route.request().url().includes('/rpc/') ? { status: 200, contentType: 'application/json', body: '[]' } : { status: 201, body: '' }); });
  // Pin the clock to 10:00 India time today, so the test does not depend on when CI happens to run.
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await page.clock.install({ time: new Date(process.env.E2E_NOW ?? `${today}T10:00:00+05:30`) });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await expect(page.getByText('You board here')).toBeVisible();
  await page.locator('.stoprow:not(.here) a').last().click();
  await expect(page.getByText('You get off here')).toBeVisible();
  await page.locator('a.btn.go').click();
  await expect(page.getByText('Get off at')).toBeVisible();
  await expect(page.getByText('not live').first()).toBeVisible();
  await page.clock.fastForward('03:00:00'); // however long the wait was, the bus has now left, so the question card appears
  await page.getByRole('button', { name: 'Packed' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Thank you')).toBeVisible();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toContain('"crowding":4');
  await ctx.close();
});

const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeToken = `${b64({ alg: 'HS256' })}.${b64({ email: 'owner@example.com' })}.sig`;
const sessionReply = (route: Route): Promise<void> => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: fakeToken, refresh_token: 'r', expires_in: 3600 }) });

/** Comes back from sign-in the way the real flow does: this phone started it (secret stored), the server hands back ?code=. */
async function comeBackWithCode(page: Page, next: 'account' | 'admin'): Promise<void> {
  await page.route('**/auth/v1/token**', sessionReply);
  await page.goto('/#/go');
  await page.evaluate((n) => localStorage.setItem('headway.pkce', JSON.stringify({ v: 'x'.repeat(43), next: n, t: Date.now() })), next);
  await page.goto('about:blank');
  await page.goto(`/?next=${next}&code=abc`);
}

test('owner dashboard: sign-in screen, then rider answers and usage', async ({ page }) => {
  await page.route('**/rest/v1/rpc/admin_overview', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    total: 12, phones: 7,
    by_line: [{ route_id: 'D2', reports: 9, phones: 5, crowding: 3.4, ride: 1.6, timing: 2.2, cleanliness: 1.9, crowded_share: 0.78 }],
    by_day: [{ day: '2026-12-22', reports: 5 }, { day: '2026-12-23', reports: 7 }],
    recent: [{ created_at: '2026-12-23T10:00:00Z', route_id: 'D2', stop_id: 'DEMO_VAS', crowding: 4, ride: null, timing: 2, cleanliness: null }],
  }) }));
  await page.route('**/rest/v1/rpc/admin_analytics', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    visits: 40, by_day: [{ day: '2026-12-23', visits: 40 }], counts: { search_empty: 3, ride_go: 5, trip_planned: 8, no_trip: 2 }, trips: { found: 8, none: 2 },
    empty_searches: [{ q: 'south bopal', n: 3, visits: 2 }],
  }) }));
  await page.route('**/rest/v1/rpc/admin_usage', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
    today: 9, week: 31, month: 88, new_users: 12, by_day: [{ day: '2026-12-23', active: 9, new: 2 }], by_hour: [{ hour: 8, n: 14 }], by_weekday: [{ dow: 3, n: 20 }],
    funnel: { opened: 40, searched: 20, planned: 10, rode: 5 },
  }) }));
  await page.goto('/#/admin');
  await expect(page.getByText('Owner sign-in')).toBeVisible();
  // Coming back from the sign-in email: a fresh page load with a code, matching the secret this phone made.
  await comeBackWithCode(page, 'admin');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('By line')).toBeVisible();
  await expect(page.locator('.stat').first()).toContainText('12');
  expect(page.url()).not.toContain('code=');
  await page.getByRole('button', { name: 'Usage' }).click();
  await expect(page.getByText('Searches that found nothing').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'south bopal' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Active users', exact: true })).toBeVisible();
  await expect(page.getByText('Started the ride (13%)')).toBeVisible();
});

test('owner dashboard refuses someone who is not the owner', async ({ page }) => {
  await page.route('**/rest/v1/rpc/admin_overview', (route) => route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"42501","message":"not allowed"}' }));
  await comeBackWithCode(page, 'admin');
  await expect(page.getByText('is not allowed to see this')).toBeVisible();
});

test('a crafted link with a session in the address does not sign anyone in', async ({ page }) => {
  await page.goto('about:blank');
  await page.goto(`/?next=account#access_token=${fakeToken}&refresh_token=r&expires_in=3600&token_type=bearer`);
  await expect(page.getByRole('heading', { name: 'headway' })).toBeVisible();
  expect(page.url()).not.toContain('access_token');
  expect(await page.evaluate(() => localStorage.getItem('headway.acct'))).toBeNull();
  expect(await page.evaluate(() => sessionStorage.getItem('headway.admin'))).toBeNull();
});

test('a crafted ?code= on a phone that never started sign-in is ignored', async ({ page }) => {
  let exchanged = false;
  await page.route('**/auth/v1/token**', (route) => { exchanged = true; return sessionReply(route); });
  await page.goto('about:blank');
  await page.goto('/?next=account&code=attacker');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
  expect(exchanged).toBe(false);
  expect(await page.evaluate(() => localStorage.getItem('headway.acct'))).toBeNull();
  expect(page.url()).not.toContain('code=');
});

test('usage events are sent anonymously and never include a stop search that found something', async ({ page }) => {
  const sent: string[] = [];
  await page.route('**/rest/v1/events', (route) => { sent.push(route.request().postData() ?? ''); return route.fulfill({ status: 201, body: '' }); });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'headway' })).toBeVisible();
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => sent.length).toBeGreaterThan(0);
  expect(sent[0]).toContain('"name":"app_open"');
  expect(sent[0]).not.toContain('"q"');
});

test('one stop before the get-off stop, the ride screen says get ready', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  // A fixed Wednesday: the weekend timetable differs, so using today's date made this test fail on Saturdays and Sundays.
  await page.clock.install({ time: new Date('2026-12-23T10:00:00+05:30') });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await page.locator('.stoprow:not(.here) a').last().click();
  await page.locator('a.btn.go').click();
  await expect(page.locator('.ridehead')).toBeVisible();
  await expect(page.locator('.dropalert')).toHaveCount(0);
  await page.clock.fastForward('00:21:00');
  await expect(page.locator('.dropalert')).toBeVisible();
});

test('account: sign in with Google, then pick a username and icon', async ({ page }) => {
  let saved = '';
  let taken = true;
  await page.route('**/rest/v1/profiles**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      if (taken) { taken = false; return route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"23505"}' }); }
      saved = req.postData() ?? ''; return route.fulfill({ status: 201, body: '' });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/auth/v1/settings', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"external":{"google":true}}' }));
  let exchange = '';
  await page.route('**/auth/v1/token**', (route) => { exchange = route.request().postData() ?? ''; return sessionReply(route); });
  let challenge = '';
  // The real button: it sends Google only a challenge; "Google" then sends the browser back with ?code=.
  await page.route('**/auth/v1/authorize**', (route) => {
    const u = new URL(route.request().url());
    challenge = u.searchParams.get('code_challenge') ?? '';
    expect(u.searchParams.get('code_challenge_method')).toBe('s256');
    return route.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_to')}&code=abc` } });
  });
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('Set up your profile')).toBeVisible();
  expect(page.url()).not.toContain('code=');
  const verifier = (JSON.parse(exchange) as { code_verifier: string }).code_verifier;
  expect(createHash('sha256').update(verifier).digest('base64url')).toBe(challenge);
  expect(await page.evaluate(() => localStorage.getItem('headway.pkce'))).toBeNull();
  await page.getByLabel('Username').fill('a');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Use 3 to 20 letters')).toBeVisible();
  await page.getByLabel('Username').fill('Metro_Fan');
  await page.getByRole('radio', { name: 'Metro' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('That username is taken')).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect(saved).toContain('"username":"Metro_Fan"');
  expect(saved).toContain('"avatar":"metro"');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible();
});

test('account: the top-right icon shows my avatar and goes back to the plain icon after sign-out', async ({ page }) => {
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill(route.request().method() === 'POST' ? { status: 201, body: '' } : { status: 200, contentType: 'application/json', body: '[]' }));
  await page.addInitScript((tok) => { if (!localStorage.getItem('headway.acct') && !sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'me@example.com' })); } }, fakeToken);
  await page.goto('/#/account');
  await expect(page.locator('.acctlink .avatar')).toHaveCount(0);
  await page.getByLabel('Username').fill('Walker_One');
  await page.getByRole('radio', { name: 'Walker' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  await expect(page.locator('.acctlink .avatar')).toBeVisible();
  await expect(page.locator('.acctlink .avatar')).toHaveText('🚶');
  await page.goto('/#/go'); // another screen draws the header again
  await expect(page.locator('.acctlink .avatar')).toHaveText('🚶');
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.locator('.acctlink .avatar')).toHaveCount(0);
});

test('account: a chosen photo makes one preview and releases it when replaced or saved', async ({ page }) => {
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill(route.request().method() === 'POST' ? { status: 201, body: '' } : { status: 200, contentType: 'application/json', body: '[]' }));
  await page.route('**/storage/v1/object/avatars/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await page.addInitScript((tok) => {
    localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'me@example.com' }));
    const w = window as unknown as { __blobs: { made: number; revoked: number } };
    w.__blobs = { made: 0, revoked: 0 };
    const make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (o: Blob | MediaSource): string => { w.__blobs.made++; return make(o); };
    URL.revokeObjectURL = (u: string): void => { w.__blobs.revoked++; drop(u); };
  }, fakeToken);
  const counts = (): Promise<{ made: number; revoked: number }> => page.evaluate(() => (window as unknown as { __blobs: { made: number; revoked: number } }).__blobs);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.goto('/#/account');
  await expect(page.getByText('Set up your profile')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect.poll(async () => (await counts()).made).toBe(1);
  await page.getByRole('radio', { name: 'Metro' }).click();
  await page.getByRole('radio', { name: 'Pin' }).click();
  expect((await counts()).made).toBe(1); // repainting with the same photo does not make more previews
  await page.locator('input[type=file]').setInputFiles({ name: 'b.png', mimeType: 'image/png', buffer: png });
  await expect.poll(async () => (await counts()).made).toBe(2);
  expect((await counts()).revoked).toBe(1); // the first preview was released
  await page.getByLabel('Username').fill('Photo_Rider');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();
  expect((await counts()).revoked).toBeGreaterThanOrEqual(2); // and the last one when saved
});

test('the content security policy in vercel.json blocks nothing the app needs', async ({ page }) => {
  const rules = (JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { headers: { source: string; headers: { key: string; value: string }[] }[] }).headers;
  const csp = rules.find((r) => r.source === '/(.*)')!.headers.find((h) => h.key === 'Content-Security-Policy-Report-Only')!.value;
  // Serve every page, script and worker from the app with the policy attached, as Vercel will.
  await page.route(/localhost:4173/, async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, headers: { ...r.headers(), 'content-security-policy': csp } }); });
  await page.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: BLANK_STYLE }));
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.addInitScript((tok) => {
    localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'me@example.com' }));
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  }, fakeToken);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.goto('/');
  await expect(page.locator('.mapwrap canvas, .map canvas').first()).toBeVisible();
  await page.goto('/#/account');
  await expect(page.getByText('Set up your profile')).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.avpreview img')).toBeVisible(); // the photo preview is a blob: image
  await page.goto('/#/go');
  await page.getByPlaceholder('From: place, address or stop').fill('Navrangpura');
  await expect(page.locator('.picker li[role=option]').first()).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)).toEqual([]);
});

test('owner: signing in with Google as the owner opens the dashboard from the account page', async ({ page }) => {
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[{"user_id":"u1","username":"owner","avatar":"bus","photo_url":null}]' }));
  await page.route('**/rest/v1/rpc/is_admin', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'true' }));
  await page.route('**/rest/v1/rpc/admin_overview', (route) => { expect(route.request().headers()['authorization']).toBe(`Bearer ${fakeToken}`); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ total: 4, phones: 3, by_line: [], by_day: [], recent: [] }) }); });
  await page.addInitScript((tok) => { localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'owner@example.com' })); }, fakeToken);
  await page.goto('/#/account');
  await page.getByRole('link', { name: 'Open admin dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.locator('.stat').first()).toContainText('4');
});

test('usage events name the line that was opened or started, and nothing else about the rider', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  const sent: string[] = [];
  await page.route('**/rest/v1/events', (route) => { sent.push(route.request().postData() ?? ''); return route.fulfill({ status: 201, body: '' }); });
  await page.route('**/api.open-meteo.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await page.clock.install({ time: new Date(process.env.E2E_NOW ?? `${today}T10:00:00+05:30`) });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await expect(page.getByText('You board here')).toBeVisible();
  await page.locator('.stoprow:not(.here) a').last().click();
  await page.locator('a.btn.go').click();
  await expect(page.getByText('Get off at')).toBeVisible();
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await expect.poll(() => sent.join('')).toMatch(/"name":"ride_go","q":"[A-Za-z0-9_-]+"/);
  const all = sent.join('');
  expect(all).toMatch(/"name":"line_open","q":"[A-Za-z0-9_-]+"/);
  expect(all).not.toMatch(/lat|lon|user|email/i);
  await ctx.close();
});

const emptyOverview = { total: 0, phones: 0, by_line: [], by_day: [], recent: [] };
test('owner dashboard: buses by day, pick a date and a stop', async ({ page }) => {
  const asked: { p_day: string; p_stop: string | null }[] = [];
  await page.route('**/rest/v1/rpc/admin_overview', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(emptyOverview) }));
  await page.route('**/rest/v1/rpc/admin_bus_day', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}') as { p_day: string; p_stop: string | null };
    asked.push(body);
    const byStop = body.p_stop != null;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      day: body.p_day, stop: body.p_stop,
      by_line: [{ route_id: 'D2', reports: byStop ? 1 : 4, phones: byStop ? 1 : 3, crowding: 3.5, ride: 1.5, timing: 1.2, cleanliness: 1, crowded_share: 0.5, opens: byStop ? null : 3, rides: byStop ? null : 1 }],
      by_hour: [{ hour: 10, reports: 2 }, { hour: 19, reports: 1 }],
    }) });
  });
  await comeBackWithCode(page, 'admin');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await page.getByRole('button', { name: 'Buses by day' }).click();
  await expect(page.getByRole('cell', { name: 'D2' })).toBeVisible();
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  expect(asked[0]).toEqual({ p_day: today, p_stop: null });
  await expect(page.locator('tbody tr').first()).toContainText('4 (3)');
  await expect(page.getByText('10:00')).toBeVisible();
  await page.getByLabel('Day').fill('2026-12-21');
  await expect.poll(() => asked.at(-1)?.p_day).toBe('2026-12-21');
  await page.getByLabel('Stop').fill('Navrangpura');
  await expect.poll(() => asked.at(-1)?.p_stop).toBe('DEMO_NAV');
  await expect(page.locator('tbody tr').first()).toContainText('1 (1)');
  await expect(page.getByText(/not recorded per stop/)).toBeVisible();
  await page.getByLabel('Stop').fill('');
  await expect.poll(() => asked.at(-1)?.p_stop).toBe(null);
});

const signedInAs = async (page: Page, email = 'rider@example.com'): Promise<void> => {
  const tok = `${b64({ alg: 'HS256' })}.${b64({ email, sub: 'u1' })}.sig`;
  await page.addInitScript((t) => localStorage.setItem('headway.acct', JSON.stringify({ access: t, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'rider@example.com' })), tok);
};

test('account: save home, work and gym, change one, clear one', async ({ page }) => {
  await signedInAs(page);
  type Row = { kind: string; name: string; lat: number; lon: number };
  let rows: Row[] = [];
  const posted: string[] = [], deleted: string[] = [];
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route('**/rest/v1/saved_places**', (route) => {
    const req = route.request();
    if (req.method() === 'POST') { const b = JSON.parse(req.postData() ?? '{}') as Row; posted.push(req.url() + ' ' + JSON.stringify(b)); rows = [...rows.filter((r) => r.kind !== b.kind), b]; return route.fulfill({ status: 201, body: '' }); }
    if (req.method() === 'DELETE') { deleted.push(req.url()); rows = rows.filter((r) => !req.url().includes(`kind=eq.${r.kind}`)); return route.fulfill({ status: 204, body: '' }); }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows) });
  });
  await page.goto('/#/account');
  await expect(page.getByRole('heading', { name: 'Saved places' })).toBeVisible();
  await expect(page.getByText('Only you can see these')).toBeVisible();
  await page.getByRole('button', { name: 'Set Home' }).click();
  await page.getByLabel('Home').fill('Navrangpura');
  await page.locator('.picker li[role=option]').first().click();
  await expect(page.getByText('Navrangpura').first()).toBeVisible();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toContain('on_conflict=user_id,kind');
  expect(posted[0]).toContain('"kind":"home"');
  expect(posted[0]).toContain('"name":"Navrangpura"');
  expect(posted[0]).toContain('"user_id":"u1"');
  expect(JSON.parse(posted[0]!.split(' ').slice(1).join(' ')).lat).toBeCloseTo(23.0364, 3);
  await page.getByRole('button', { name: 'Set Gym' }).click();
  await page.getByLabel('Gym').fill('Maninagar');
  await page.locator('.picker li[role=option]').first().click();
  await expect.poll(() => posted.length).toBe(2);
  await page.getByRole('button', { name: 'Clear Home' }).click();
  await expect.poll(() => deleted.length).toBe(1);
  expect(deleted[0]).toContain('kind=eq.home');
  expect(deleted[0]).toContain('user_id=eq.u1');
  await expect(page.getByRole('button', { name: 'Set Home' })).toBeVisible();
});

test('account: a place outside Ahmedabad is not saved', async ({ page, context }) => {
  // Place search already hides results outside the area, so the way in is the phone's own location (here: Mumbai).
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 18.922, longitude: 72.8347 });
  await signedInAs(page);
  const posted: string[] = [];
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  await page.route('**/rest/v1/saved_places**', (route) => { if (route.request().method() === 'POST') posted.push('x'); return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }); });
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Set Work' }).click();
  await page.getByRole('button', { name: 'Use my location' }).click();
  await expect(page.getByText(/Ahmedabad area/i)).toBeVisible();
  expect(posted).toHaveLength(0);
});

test('plan: saved places appear as one-tap shortcuts when signed in, and not when signed out', async ({ page }) => {
  await signedInAs(page);
  await page.route('**/rest/v1/saved_places**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ kind: 'home', name: 'Navrangpura', lat: 23.0364, lon: 72.5614 }, { kind: 'gym', name: 'Maninagar', lat: 22.9967, lon: 72.6008 }]) }));
  await page.goto('/#/go');
  await expect(page.getByRole('button', { name: 'Home' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gym' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Work' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Home' }).first().click();
  await expect(page.getByPlaceholder('From: place, address or stop')).toHaveValue('Navrangpura');
});

test('plan: From starts as the current location, and a chosen From is left alone', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem('headway.locask', '1'));
  await page.goto('/#/go');
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('My location');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('');
  // A From already in the link (a shared or saved trip) is never replaced.
  await page.goto('/#/go?f=' + encodeURIComponent('s:DEMO_NAV'));
  await expect(page.getByLabel('From', { exact: true })).not.toHaveValue('My location');
  await ctx.close();
});

test('plan: location blocked, From stays empty with no error', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  await page.goto('/#/go');
  await expect(page.getByLabel('To', { exact: true })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('');
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0);
  await ctx.close();
});

test('first open asks about location once, with a reason, and the app works if the rider says not now', async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  await page.goto('/');
  const ask = page.getByRole('dialog', { name: /location/i });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText(/never leave your phone|only how far along/i);
  await ask.getByRole('button', { name: 'Not now' }).click();
  await expect(ask).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('dialog')).toHaveCount(0); // asked once only
  await page.locator('nav.tabs a[href="#/routes"]').click(); // the app still works
  await expect(page).toHaveURL(/#\/routes/);
  await ctx.close();
});

test('first open: Allow location asks the browser, and nothing is asked when it is already allowed', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 } });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  await page.addInitScript(() => { (window as unknown as { __asked: number }).__asked = 0; const g = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation); navigator.geolocation.getCurrentPosition = (...a) => { (window as unknown as { __asked: number }).__asked++; return g(...a); }; });
  await page.goto('/');
  const ask = page.getByRole('dialog', { name: /location/i });
  await expect(ask).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(0); // no browser prompt until the rider agrees
  await ask.getByRole('button', { name: 'Allow location' }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBeGreaterThan(0);
  const granted = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  const p2 = await granted.newPage();
  await p2.goto('/');
  await p2.waitForTimeout(500);
  await expect(p2.getByRole('dialog')).toHaveCount(0);
  await granted.close(); await ctx.close();
});

// One ride per kind of vehicle, from the demo timetable: a city bus (D2), a BRTS line (D1) and the metro (M1).
const TT = JSON.parse(readFileSync('public/demo/timetable.json', 'utf8')) as { stops: [string, string, number, number][]; routes: [string, string, string, string][]; patterns: { r: number; s: number[] }[] };
const firstStopOf = (routeId: string): { pattern: number; at: string } => {
  const r = TT.routes.findIndex((x) => x[0] === routeId);
  const pattern = TT.patterns.findIndex((x) => x.r === r);
  return { pattern, at: TT.stops[TT.patterns[pattern]!.s[0]!]![0] };
};
for (const [routeId, vehicle] of [['D2', 'bus'], ['D1', 'bus'], ['M1', 'train']] as const) {
  test(`ride ${routeId}: the four questions appear once the ${vehicle} has left, and the answers are sent with the line`, async ({ page }) => {
    const sent: Record<string, unknown>[] = [];
    await page.route('**/rest/v1/ride_reports', (route) => { sent.push(JSON.parse(route.request().postData() ?? '{}')); return route.fulfill({ status: 201, body: '' }); });
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    await page.clock.install({ time: new Date(`${today}T10:00:00+05:30`) });
    const { pattern, at } = firstStopOf(routeId);
    await page.goto(`/#/ride/${routeId}?p=${pattern}&at=${at}`);
    await expect(page.getByText(/leaves .* in \d+ min/)).toBeVisible();
    await expect(page.getByRole('heading', { name: "How's your ride?" })).toHaveCount(0); // not before it has left
    await page.clock.fastForward('00:45:00');
    await expect(page.getByRole('heading', { name: "How's your ride?" })).toBeVisible();
    // The set questions, in order, with the words riders read. The wording follows the vehicle.
    const asks = ['How much space is there?', 'How is the ride?', `Was the ${vehicle} on time?`, 'How clean is it?'];
    for (const a of asks) await expect(page.getByRole('group', { name: a })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send' })).toBeDisabled();
    await page.getByRole('group', { name: asks[0]! }).getByRole('button', { name: 'Standing only' }).click();
    await page.getByRole('group', { name: asks[1]! }).getByRole('button', { name: 'Smooth' }).click();
    await page.getByRole('group', { name: asks[2]! }).getByRole('button', { name: 'A bit late' }).click();
    await page.getByRole('group', { name: asks[3]! }).getByRole('button', { name: 'Clean' }).click();
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.getByText(/Thank you/)).toBeVisible();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ route_id: routeId, stop_id: at, crowding: 3, ride: 1, timing: 2, cleanliness: 1 });
    expect(typeof sent[0]!.device_id).toBe('string');
    expect(Object.keys(sent[0]!).sort()).toEqual(['answered_at', 'cleanliness', 'crowding', 'device_id', 'ride', 'route_id', 'stop_id', 'timing', 'trip_key']); // which bus and when, nothing else about the rider
  });
}

test('Go and Share my ride only open shortly before the bus leaves', async ({ page }) => {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const { pattern, at } = firstStopOf('D2');
  await page.clock.install({ time: new Date(`${today}T04:00:00+05:30`) }); // hours before the first bus
  await page.goto(`/#/line/D2?p=${pattern}&at=${at}`);
  await expect(page.getByText(/Go opens at .*30 minutes before the bus leaves/)).toBeVisible();
  await expect(page.locator('a.btn.go')).toHaveCount(0);
  await page.goto(`/#/ride/D2?p=${pattern}&at=${at}`);
  await expect(page.getByText(/Sharing your ride opens at/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Share my ride/ })).toHaveCount(0);
  await page.clock.fastForward('01:40:00'); // now within 30 minutes of the first bus
  await expect(page.getByRole('button', { name: /Share my ride/ })).toBeVisible();
});

// A simulated journey: the phone's GPS walks along each line's stops, one fix at a time.
for (const [routeId, vehicle] of [['D2', 'bus'], ['D1', 'bus'], ['M1', 'train']] as const) {
  test(`simulated GPS on ${routeId}: sharing sends growing distance only, and stops when the ${vehicle} arrives`, async ({ browser }) => {
    const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
    await ctx.route('**/*.supabase.co/**', fakeBackend);
    await ctx.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: BLANK_STYLE }));
    await ctx.addInitScript((tok) => {
      localStorage.setItem('headway.locask', '1');
      localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'me@example.com' }));
      (window as unknown as { __cb: PositionCallback[] }).__cb = [];
      navigator.geolocation.watchPosition = (ok: PositionCallback) => { (window as unknown as { __cb: PositionCallback[] }).__cb.push(ok); return 1; };
    }, fakeToken);
    const page = await ctx.newPage();
    const pings: { progress: number; body: string }[] = []; let deleted = 0;
    await page.route('**/rest/v1/live_pings**', (route) => {
      const m = route.request().method();
      if (m === 'POST') { const body = route.request().postData() ?? ''; pings.push({ progress: (JSON.parse(body) as { progress: number }).progress, body }); }
      if (m === 'DELETE') deleted++;
      return route.fulfill({ status: 201, body: '' });
    });
    const { pattern, at } = firstStopOf(routeId);
    const path = TT.patterns[pattern]!.s.map((i) => TT.stops[i]!);
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    await page.clock.install({ time: new Date(`${today}T10:00:00+05:30`) });
    await page.goto(`/#/ride/${routeId}?p=${pattern}&at=${at}`);
    await page.getByRole('button', { name: /Share my ride/ }).click();
    const fix = (lat: number, lon: number): Promise<void> => page.evaluate(([la, lo]) => { for (const cb of (window as unknown as { __cb: PositionCallback[] }).__cb) cb({ coords: { latitude: la, longitude: lo, accuracy: 10 } } as GeolocationPosition); }, [lat, lon] as [number, number]);
    // Stand at each stop in turn, 15 s apart (the app sends at most once every 10 s).
    for (const stop of path) { await fix(stop[2], stop[3]); await page.clock.fastForward('00:00:15'); }
    await expect.poll(() => pings.length).toBeGreaterThanOrEqual(path.length - 1);
    const progress = pings.map((x) => x.progress);
    expect(progress).toEqual([...progress].sort((a, b) => a - b)); // only ever forward
    expect(progress[progress.length - 1]!).toBeGreaterThan(progress[0]! + 500);
    for (const x of pings) { expect(x.body).not.toMatch(/lat|lon/); expect(Object.keys(JSON.parse(x.body) as object).sort()).toEqual(['progress', 'trip_key', 'user_id']); }
    // The journey ends: sharing stops, the row is deleted, and the button offers to start again.
    await page.clock.fastForward('03:00:00');
    await expect.poll(() => deleted).toBeGreaterThan(0);
    const before = pings.length;
    await fix(path[0]![2], path[0]![3]);
    await page.clock.fastForward('00:00:30');
    expect(pings.length).toBe(before); // nothing is sent after the trip ends
    await ctx.close();
  });
}

test('plan: signed out, there are no saved-place shortcuts and no request for them', async ({ page }) => {
  let asked = 0;
  await page.route('**/rest/v1/saved_places**', (route) => { asked++; return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }); });
  await page.goto('/#/go');
  await expect(page.getByPlaceholder('From: place, address or stop')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Home' })).toHaveCount(0);
  expect(asked).toBe(0);
});

test('a rider who is not the owner does not see the admin button', async ({ page }) => {
  await page.route('**/rest/v1/profiles**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[{"user_id":"u1","username":"rider","avatar":"bus","photo_url":null}]' }));
  await page.route('**/rest/v1/rpc/is_admin', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'false' }));
  await page.addInitScript((tok) => { localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'rider@example.com' })); }, fakeToken);
  await page.goto('/#/account');
  await expect(page.getByText('Your profile')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open admin dashboard' })).toBeHidden();
});

test('live bus: share my ride sends only distance along the route, and the rider-reported position shows', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  await ctx.addInitScript((tok) => {
    localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'me@example.com' }));
    // A phone standing at Vastrapur, the start of line M1.
    navigator.geolocation.watchPosition = (ok: PositionCallback) => { setTimeout(() => ok({ coords: { latitude: 23.0378, longitude: 72.529, accuracy: 10 } } as GeolocationPosition), 100); return 1; };
  }, fakeToken);
  const page = await ctx.newPage();
  const pings: string[] = []; let deleted = false;
  await ctx.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: BLANK_STYLE }));
  await page.route('**/rest/v1/rpc/bus_position', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"progress":1200,"riders":2,"age":4}' }));
  await page.route('**/rest/v1/live_pings**', (route) => {
    const m = route.request().method();
    if (m === 'POST') pings.push(route.request().postData() ?? ''); if (m === 'DELETE') deleted = true;
    return route.fulfill({ status: 201, body: '' });
  });
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await page.clock.install({ time: new Date(`${today}T10:00:00+05:30`) });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await page.locator('.stoprow:not(.here) a').last().click();
  await page.locator('a.btn.go').click();
  await expect(page.getByText(/Rider-reported: the (bus|train) is between/)).toBeVisible();
  // The map really draws: the route line and the rider-reported dot (orange) are on the canvas.
  await expect(page.locator('.ridemap canvas')).toBeVisible();
  await expect.poll(async () => countColour(PNG.sync.read(await page.locator('.ridemap').screenshot()), [232, 113, 10], 14)).toBeGreaterThan(30);
  const shot = PNG.sync.read(await page.locator('.ridemap').screenshot());
  expect(shot.width * shot.height - countColour(shot, [233, 239, 233], 6)).toBeGreaterThan(300); // something other than the blank background: the route line
  await page.getByRole('button', { name: /Share my ride to show the (bus|train) live/ }).click();
  await expect.poll(() => pings.length).toBeGreaterThan(0);
  expect(pings[0]).toContain('"trip_key"');
  expect(pings[0]).toMatch(/"progress":\d+/);
  expect(pings[0]).not.toMatch(/lat|lon/);
  await page.getByRole('button', { name: 'Stop sharing my ride' }).click();
  await expect.poll(() => deleted).toBe(true);
});

test('account: when Google is not switched on, say so instead of showing an error page', async ({ page }) => {
  await page.route('**/auth/v1/settings', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"external":{"google":false}}' }));
  await page.goto('/#/account');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('Sign-in is not switched on yet')).toBeVisible();
  expect(page.url()).toContain('/#/account');
});

test('"Use my location" is offered at one end of a trip only', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const page = await ctx.newPage();
  await page.goto('/#/go');
  const ends = page.locator('.picker');
  const gps = (i: number) => ends.nth(i).getByRole('button', { name: 'Use my location' });
  await gps(0).click();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('My location');
  await expect(gps(1)).toBeHidden();
  // Swapping moves the choice, so the button moves too.
  await page.getByRole('button', { name: 'Swap start and destination' }).click();
  await expect(gps(0)).toBeHidden();
  await expect(gps(1)).toBeVisible();
  // Typing something else frees it again.
  await page.getByLabel('To', { exact: true }).fill('nav');
  await expect(gps(0)).toBeVisible();
  await ctx.close();
});

test('a rider is asked once per ride, and others see how full it is', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'] });
  const sent: string[] = [];
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  const asked = new Set<string>();
  await ctx.route('**/rest/v1/rpc/trip_crowding', (route) => {
    const keys = (JSON.parse(route.request().postData() ?? '{}') as { p_trips: string[] }).p_trips;
    keys.forEach((k) => asked.add(k));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(Object.fromEntries(keys.map((k) => [k, { level: 2, riders: 1, age: 180, stop: null }]))) });
  });
  await ctx.route('**/rest/v1/ride_reports', (route) => { sent.push(route.request().postData() ?? ''); return route.fulfill({ status: 201, body: '' }); });
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-23T10:00:00+05:30') });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await expect(page.getByText('Seats left · 1 rider').first()).toBeVisible();
  // The stop's departure list shows it too, for the same vehicles.
  const line = page.url();
  const at = new URL(line).hash.match(/at=([^&]+)/)![1]!;
  await page.goto(`/#/stop/${at}`);
  await expect(page.locator('.deps .crowd').first()).toContainText('Seats left');
  await page.goto(line);
  await page.locator('.stoprow:not(.here) a').last().click();
  await page.locator('a.btn.go').click();
  await expect(page.locator('.ridehead')).toContainText('Seats left · 1 rider');
  await page.clock.fastForward('00:08:00');
  await page.getByRole('button', { name: 'Seats left', exact: true }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Thank you.')).toBeVisible();
  // The answer is filed under the same vehicle the stop and line screens look up.
  expect(asked.has((JSON.parse(sent[0]!) as { trip_key: string }).trip_key)).toBe(true);
  // Reopening the same ride mid-journey follows the same vehicle and does not ask again.
  const ride = page.url();
  await page.reload();
  await expect(page.locator('.ridehead')).toContainText('Next stop');
  expect(page.url()).toBe(ride);
  await expect(page.getByText("How's your ride?")).toHaveCount(0);
  await ctx.close();
});

test('the ride map shows the same stops as the list, stays in place, and follows a tapped stop', async ({ browser }) => {
  // Service workers off, so the stand-in map style below is what the map really gets.
  const ctx = await browser.newContext({ geolocation: { latitude: 23.0486, longitude: 72.5337 }, permissions: ['geolocation'], serviceWorkers: 'block' });
  await ctx.route('**/*.supabase.co/**', fakeBackend);
  await ctx.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#222' } }] }) }));
  const page = await ctx.newPage();
  await page.clock.install({ time: new Date('2026-12-23T10:00:00+05:30') });
  await page.goto('/');
  await page.locator('a.dep').first().click();
  await page.locator('.stoprow:not(.here) a').first().click();
  await page.locator('a.btn.go').click();
  const map = page.locator('.ridemap');
  await expect(map.locator('canvas')).toBeVisible();
  const listed = await page.locator('.ridebody .stoprow').count();
  await expect(map).toHaveAttribute('data-stops', String(listed));
  // Redrawing the screen must not take the map out of the page: that cuts off a drag or pinch.
  await page.evaluate(() => {
    const w = window as unknown as { removed: number };
    w.removed = 0;
    new MutationObserver((all) => { for (const m of all) for (const n of m.removedNodes) if (n instanceof Element && (n.matches('.ridemap') || n.querySelector('.ridemap'))) w.removed++; }).observe(document.body, { childList: true, subtree: true });
  });
  await page.clock.runFor(31_000);
  expect(await page.evaluate(() => (window as unknown as { removed: number }).removed)).toBe(0);
  await expect(map.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  const last = page.locator('.ridebody .stoprow').last();
  await last.click();
  await expect(map).toHaveAttribute('data-focus', (await last.locator('.nm').innerText()).split('\n')[0]!);
  await ctx.close();
});
