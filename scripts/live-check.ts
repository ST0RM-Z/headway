/**
 * Checks a deployed Headway from the outside, read-only (nothing is written to the database).
 *   node --experimental-strip-types scripts/live-check.ts <site-url> [env] [git-sha]
 * - the page, manifest and version answer, and the security headers are present
 * - the public database key is refused on every private table and admin function
 * - the public bus-position call still answers (this also counts as activity, which stops the free database pausing)
 * Exits 1 with a list of what is wrong.
 */
import { REPORTS_KEY, SERVICES } from '../src/services.ts';

const WANT: [string, string][] = [
  ['x-content-type-options', 'nosniff'],
  ['x-frame-options', 'DENY'],
  ['referrer-policy', 'strict-origin-when-cross-origin'],
];

export function checkHeaders(h: Headers): string[] {
  const bad: string[] = [];
  for (const [k, v] of WANT) if (h.get(k) !== v) bad.push(`header ${k} should be ${v}, got ${h.get(k) ?? 'nothing'}`);
  if (!h.get('content-security-policy') && !h.get('content-security-policy-report-only')) bad.push('header content-security-policy is missing');
  return bad;
}

export function checkVersion(v: unknown, env: string, sha?: string): string[] {
  const o = v as { env?: string; sha?: string } | null;
  if (!o || typeof o !== 'object') return ['version.json is not JSON'];
  if (o.env !== env) return [`version.json says env ${String(o.env)}, expected ${env}`];
  if (sha && o.sha !== sha) return [`version.json says commit ${String(o.sha)}, expected ${sha}`];
  return [];
}

/** The public key must be refused: 401, 403 or 404 mean "not allowed" or "not there". Anything else is a leak. */
export function checkDenied(what: string, status: number): string[] {
  return [401, 403, 404].includes(status) ? [] : [`${what} answered ${status} to the public key; it should be refused`];
}

const TABLES = ['events', 'ride_reports', 'live_pings', 'profiles', 'admins', 'saved_places', 'rate_limits'];
const ADMIN_RPCS = ['admin_bus_day', 'admin_analytics', 'admin_overview', 'admin_usage'];

async function main(): Promise<void> {
  const [site, env = 'prod', sha] = process.argv.slice(2);
  if (!site) { console.error('usage: live-check.ts <site-url> [env] [git-sha]'); process.exit(2); }
  const base = site.replace(/\/$/, '');
  const db = SERVICES.reports.url;
  const key = { apikey: REPORTS_KEY, Authorization: `Bearer ${REPORTS_KEY}` };
  const bad: string[] = [];
  const get = (url: string, init?: RequestInit): Promise<Response> => fetch(url, { signal: AbortSignal.timeout(15000), ...init });

  const home = await get(`${base}/`);
  if (!home.ok || !(await home.text()).includes('<title>')) bad.push(`home page answered ${home.status}`);
  bad.push(...checkHeaders(home.headers));
  const ver = await get(`${base}/version.json`, { cache: 'no-store' });
  bad.push(...(ver.ok ? checkVersion(await ver.json(), env, sha) : [`version.json answered ${ver.status}`]));
  for (const p of ['/manifest.webmanifest', '/sw.js']) { const r = await get(`${base}${p}`); if (!r.ok) bad.push(`${p} answered ${r.status}`); }

  for (const t of TABLES) bad.push(...checkDenied(`table ${t}`, (await get(`${db}/rest/v1/${t}?select=*&limit=1`, { headers: key })).status));
  for (const f of ADMIN_RPCS) bad.push(...checkDenied(`function ${f}`, (await get(`${db}/rest/v1/rpc/${f}`, { method: 'POST', headers: { ...key, 'Content-Type': 'application/json' }, body: '{}' })).status));

  const bus = await get(`${db}/rest/v1/rpc/bus_position`, { method: 'POST', headers: { ...key, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_trip: 'ci-live-check' }) });
  if (bus.status !== 200) bad.push(`bus_position answered ${bus.status}, expected 200`);
  const settings = await get(`${db}/auth/v1/settings`, { headers: { apikey: REPORTS_KEY } });
  if (!settings.ok || ((await settings.json()) as { external?: { google?: boolean } }).external?.google !== true) bad.push('Google sign-in is not switched on');

  if (bad.length) { console.error(`LIVE CHECK FAILED for ${base}:\n- ${bad.join('\n- ')}`); process.exit(1); }
  console.log(`live check passed for ${base} (${env}${sha ? ` at ${sha.slice(0, 7)}` : ''}): headers, version, private data refused, bus position answers`);
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) void main();
