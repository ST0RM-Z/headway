// Load test for Headway, run from your own computer with k6 (https://k6.io, free).
//
//   Static files only (safe, run this first, point it at a PREVIEW url, not a project you care about):
//     k6 run -e BASE_URL=https://your-preview.vercel.app load/k6-headway.js
//
//   Also read the aggregate bus position (one read-only database call, every 15 seconds like a rider on a trip):
//     k6 run -e BASE_URL=https://your-preview.vercel.app \
//            -e SUPABASE_URL=https://xxxx.supabase.co -e SUPABASE_KEY=<publishable key> \
//            -e TRIP=<a trip key from the app> load/k6-headway.js
//
// Do NOT add writes (events, ride answers) against production: they would fill your real analytics, use up the free
// egress, and from one computer they would hit the per-network limits within seconds, which only proves the limiter works.
//
// What to look at: http_req_failed (should stay under 1%), http_req_duration p(95), and Vercel's Usage page afterwards.
// Start small. A free plan is not meant for a stress test: ramp up in steps and stop when p(95) climbs or errors appear.
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = (__ENV.BASE_URL || '').replace(/\/$/, '');
const DB = (__ENV.SUPABASE_URL || '').replace(/\/$/, '');
const KEY = __ENV.SUPABASE_KEY || '';
const TRIP = __ENV.TRIP || '';

export const options = {
  scenarios: {
    visitors: {
      executor: 'ramping-vus',
      startVUs: 1,
      stages: [
        { duration: '30s', target: 10 },
        { duration: '1m', target: 10 },
        { duration: '30s', target: 30 },
        { duration: '1m', target: 30 },
        { duration: '30s', target: 0 },
      ],
    },
  },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<1500'] },
};

export function setup() {
  if (!BASE) throw new Error('Set BASE_URL, for example -e BASE_URL=https://your-preview.vercel.app');
}

export default function () {
  // A first-time visitor: the page, then the files it names.
  const page = http.get(`${BASE}/`);
  check(page, { 'page is 200': (r) => r.status === 200 });
  const assets = [...page.body.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css|mjs))"/g)].map((m) => m[1]);
  if (assets.length) http.batch(assets.map((a) => ['GET', `${BASE}${a}`]));
  http.get(`${BASE}/version.json`);

  // A rider with a trip open asks for the bus position every 15 seconds.
  if (DB && KEY && TRIP) {
    const headers = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
    for (let i = 0; i < 4; i++) {
      const r = http.post(`${DB}/rest/v1/rpc/bus_position`, JSON.stringify({ p_trip: TRIP }), { headers });
      check(r, { 'bus_position answered': (x) => x.status === 200 });
      sleep(15);
    }
  } else {
    sleep(5);
  }
}
