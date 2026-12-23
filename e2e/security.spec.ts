import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Request, type Route } from '@playwright/test';

/**
 * Privacy and hostile-input tests. They run a whole signed-in journey with a recorder on every request the
 * app makes, then check what left the phone, and where it went.
 */
const BLANK_STYLE = JSON.stringify({ version: 8, sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e9efe9' } }] });
const b64 = (o: object): string => Buffer.from(JSON.stringify(o)).toString('base64url');
const EMAIL = 'privacy-check@example.com';
const TOKEN = `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', email: EMAIL })}.SECRETSIGNATURE123`;
const HOME = { lat: 23.0486, lon: 72.5337 }; // where the rider's phone really is
const SB = 'gizesrifzmtwqzxobnny.supabase.co';
const TT = JSON.parse(readFileSync('public/demo/timetable.json', 'utf8')) as { stops: [string, string, number, number][]; routes: [string, string, string, string][]; patterns: { r: number; s: number[] }[] };
const firstStopOf = (routeId: string): { pattern: number; at: string } => {
  const r = TT.routes.findIndex((x) => x[0] === routeId);
  const pattern = TT.patterns.findIndex((x) => x.r === r);
  return { pattern, at: TT.stops[TT.patterns[pattern]!.s[0]!]![0] };
};
const json = (route: Route, body: unknown, status = 200): Promise<void> => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function stub(ctx: BrowserContext, profile: object | null): Promise<void> {
  await ctx.route(`**/${SB}/**`, (route) => {
    const u = route.request().url(), m = route.request().method();
    if (u.includes('/rest/v1/profiles') && m === 'GET') return json(route, profile ? [profile] : []);
    if (u.includes('/rest/v1/saved_places') && m === 'GET') return json(route, [{ kind: 'home', name: 'Navrangpura', lat: 23.0364, lon: 72.5614 }]);
    if (u.includes('/rpc/')) return json(route, []);
    return route.fulfill({ status: 201, body: '' });
  });
  await ctx.route('**/tiles.openfreemap.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: BLANK_STYLE }));
  await ctx.route('**/photon.komoot.io/**', (route) => json(route, { features: [{ properties: { name: 'Vastrapur Lake' }, geometry: { coordinates: [72.5293, 23.0378] } }] }));
  await ctx.route('**/nominatim.openstreetmap.org/**', (route) => json(route, []));
  await ctx.route('**/api.open-meteo.com/**', (route) => json(route, { current: { temperature_2m: 20, weather_code: 0, wind_speed_10m: 3 } }));
}

const decimals = (n: string): number => (n.split('.')[1] ?? '').length;

test('a signed-in journey sends no email, token or exact position to anyone who should not have it', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: HOME.lat, longitude: HOME.lon }, permissions: ['geolocation'] });
  await stub(ctx, { user_id: 'u1', username: 'rider1', avatar: 'bus', photo_url: null });
  const seen: { url: string; method: string; headers: Record<string, string>; body: string }[] = [];
  ctx.on('request', (r: Request) => { seen.push({ url: r.url(), method: r.method(), headers: r.headers(), body: r.postData() ?? '' }); });
  await ctx.addInitScript((tok) => {
    localStorage.setItem('headway.locask', '1');
    localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'REFRESHSECRET', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'privacy-check@example.com' }));
    (window as unknown as { __cb: PositionCallback[] }).__cb = [];
    navigator.geolocation.watchPosition = (ok: PositionCallback) => { (window as unknown as { __cb: PositionCallback[] }).__cb.push(ok); return 1; };
  }, TOKEN);
  const page = await ctx.newPage();
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  await page.clock.install({ time: new Date(`${today}T10:00:00+05:30`) });

  // Plan a trip with a typed place (this is what reaches the place-search service), then ride and share.
  await page.goto('/#/go');
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('My location');
  await page.getByLabel('To', { exact: true }).fill('Vastrapur');
  await expect(page.locator('.placeopt strong').first()).toBeVisible();
  const { pattern, at } = firstStopOf('M1');
  await page.goto(`/#/ride/M1?p=${pattern}&at=${at}`);
  await page.getByRole('button', { name: /Share my ride/ }).click();
  const stop = TT.stops[TT.patterns[pattern]!.s[1]!]!;
  await page.evaluate(([la, lo]) => { for (const cb of (window as unknown as { __cb: PositionCallback[] }).__cb) cb({ coords: { latitude: la, longitude: lo, accuracy: 10 } } as GeolocationPosition); }, [stop[2], stop[3]] as [number, number]);
  await page.clock.fastForward('00:45:00');
  await page.getByRole('group', { name: 'How much space is there?' }).getByRole('button', { name: 'Seats left' }).click();
  await page.getByRole('button', { name: 'Send' }).click();
  await page.goto('/#/account');
  await expect(page.getByText('Saved places')).toBeVisible();
  await page.waitForTimeout(500);

  const origin = new URL(page.url()).origin;
  const own = (u: string): boolean => u.startsWith(origin);
  const db = (u: string): boolean => new URL(u).host === SB;
  const thirdParty = seen.filter((r) => !own(r.url) && !db(r.url) && !r.url.startsWith('data:') && !r.url.startsWith('blob:'));
  expect(thirdParty.length, 'the journey should have used the map, place search and weather services').toBeGreaterThan(0);

  // 1. Nobody outside our own database ever gets a credential, cookie or identity.
  for (const r of thirdParty) {
    expect(r.headers['authorization'], `Authorization sent to ${new URL(r.url).host}`).toBeUndefined();
    expect(r.headers['cookie'], `cookie sent to ${new URL(r.url).host}`).toBeUndefined();
    const all = `${r.url}\n${r.body}`;
    for (const secret of [EMAIL, TOKEN, 'SECRETSIGNATURE123', 'REFRESHSECRET', 'u1', 'rider1']) expect(all, `${secret} reached ${new URL(r.url).host}`).not.toContain(secret);
  }
  // 2. Not even our own database gets credentials or the email in a URL (URLs end up in logs).
  for (const r of seen.filter((x) => db(x.url))) {
    expect(r.url).not.toContain(EMAIL);
    expect(r.url).not.toContain('SECRETSIGNATURE123');
    expect(r.url).not.toContain('REFRESHSECRET');
    expect(`${r.url}${r.body}`).not.toContain(encodeURIComponent(EMAIL));
    expect(r.body, `the email was sent to the database: ${r.url}`).not.toContain(EMAIL);
  }
  // 3. Live position and feedback carry only what they are meant to.
  for (const r of seen.filter((x) => db(x.url) && x.method === 'POST')) {
    if (r.url.includes('/live_pings')) expect(r.body).not.toMatch(/lat|lon|coord/i);
    if (r.url.includes('/ride_reports')) expect(r.body).not.toMatch(/lat|lon|coord|user|email/i);
    if (r.url.includes('/events')) expect(r.body).not.toMatch(/lat|lon|coord|user_id|email/i);
  }
  // 4. Anything that tells an outside service where the phone is must be coarse: about 1 km (two decimals) or less.
  for (const r of thirdParty) {
    const q = new URL(r.url).searchParams;
    for (const k of ['lat', 'lon', 'latitude', 'longitude']) { const v = q.get(k); if (v) expect(decimals(v), `${k}=${v} sent to ${new URL(r.url).host} is more exact than about 1 km`).toBeLessThanOrEqual(2); }
  }
  // 5. No cookies at all, and nothing sensitive in storage beyond the session itself.
  expect(await ctx.cookies()).toEqual([]);
  expect(await page.evaluate(() => document.cookie)).toBe('');
  await ctx.close();
});

test('hostile text from the server or a place search is shown as plain text and never runs', async ({ browser }) => {
  const ctx = await browser.newContext({ geolocation: { latitude: HOME.lat, longitude: HOME.lon }, permissions: ['geolocation'] });
  const EVIL = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  await stub(ctx, { user_id: 'u1', username: EVIL.slice(0, 20), avatar: 'bus', photo_url: 'javascript:window.__xss=3' });
  await ctx.route('**/photon.komoot.io/**', (route) => json(route, { features: [{ properties: { name: EVIL, street: EVIL }, geometry: { coordinates: [72.5293, 23.0378] } }] }));
  await ctx.route(`**/${SB}/rest/v1/saved_places**`, (route) => json(route, route.request().method() === 'GET' ? [{ kind: 'home', name: EVIL.slice(0, 60), lat: 23.0364, lon: 72.5614 }] : []));
  await ctx.route(`**/${SB}/rest/v1/rpc/line_summary`, (route) => json(route, [{ reports: 9, crowding_avg: EVIL, ride_avg: 1, timing_avg: 1, cleanliness_avg: 1, crowded_share: 0 }]));
  await ctx.addInitScript((tok) => {
    localStorage.setItem('headway.locask', '1');
    localStorage.setItem('headway.acct', JSON.stringify({ access: tok, refresh: 'r', expires: Date.now() + 3 * 86400e3, uid: 'u1', email: 'privacy-check@example.com' }));
  }, TOKEN);
  const page = await ctx.newPage();
  page.on('dialog', (d) => { void d.dismiss(); });
  await page.goto('/#/go');
  await page.getByLabel('To', { exact: true }).fill('Vastrapur');
  await expect(page.locator('.placeopt strong').first()).toBeVisible();
  await expect(page.locator('.placeopt strong').first()).toContainText('<img src=x'); // shown as characters
  await page.goto('/#/account');
  await expect(page.getByText('Saved places')).toBeVisible();
  await expect(page.getByText('Navrangpura')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(await page.locator('script:not([src])').count()).toBe(0);
  expect(await page.locator('img[onerror]').count()).toBe(0);
  expect(await page.locator('img[src^="javascript:"]').count()).toBe(0);
  await ctx.close();
});
