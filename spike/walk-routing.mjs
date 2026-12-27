// Throwaway measurement: how big is a walking network for the city, and how wrong is straight-line x 1.3?
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadCity } from '../cities/index.ts';

const { bounds: b } = loadCity(process.env.CITY).city;
const rad = Math.PI / 180;
const dist = (a, c) => Math.hypot((a[0] - c[0]) * 111195, (a[1] - c[1]) * 111195 * Math.cos(a[0] * rad));
const BANNED = /^(motorway|motorway_link|proposed|construction|abandoned|raceway)$/;

async function load() {
  if (process.argv[2]) return JSON.parse(readFileSync(process.argv[2], 'utf8')).elements;
  const q = `[out:json][timeout:600];way["highway"](${b.s},${b.w},${b.n},${b.e});out body;>;out skel qt;`;
  for (const url of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), headers: { 'user-agent': 'headway-build/0.1 (+https://github.com/ST0RM-Z/headway)' }, signal: AbortSignal.timeout(600_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j.remark) throw new Error(j.remark);
      return j.elements;
    } catch (e) { console.warn(`${new URL(url).host}: ${e.message}`); }
  }
  throw new Error('no street data');
}

const els = await load();
const pos = new Map(els.filter((e) => e.type === 'node').map((n) => [n.id, [n.lat, n.lon]]));
const ways = els.filter((e) => e.type === 'way' && !BANNED.test(e.tags.highway) && e.tags.foot !== 'no' && !(/^(private|no)$/.test(e.tags.access ?? '') && !e.tags.foot));
const id = new Map(), pts = [], adj = [];
const node = (n) => { let i = id.get(n); if (i === undefined) { id.set(n, (i = pts.length)); pts.push(pos.get(n)); adj.push([]); } return i; };
let km = 0;
for (const w of ways) for (let k = 1; k < w.nodes.length; k++) {
  if (!pos.has(w.nodes[k - 1]) || !pos.has(w.nodes[k])) continue;
  const u = node(w.nodes[k - 1]), v = node(w.nodes[k]), d = dist(pts[u], pts[v]);
  adj[u].push([v, d]); adj[v].push([u, d]); km += d / 1000;
}

// Largest connected part only: a point snapped to an island could never be routed.
const comp = new Int32Array(pts.length).fill(-1); const sizes = [];
for (let s = 0; s < pts.length; s++) if (comp[s] < 0) {
  const c = sizes.length, stack = [s]; comp[s] = c; let n = 0;
  while (stack.length) { const u = stack.pop(); n++; for (const [v] of adj[u]) if (comp[v] < 0) { comp[v] = c; stack.push(v); } }
  sizes.push(n);
}
const main = sizes.indexOf(Math.max(...sizes));

// Download size: coordinates as differences in ~1 m steps, then edges as index differences, gzipped.
const buf = [];
const varint = (n) => { let z = n < 0 ? -2 * n - 1 : 2 * n; while (z > 127) { buf.push((z % 128) | 128); z = Math.floor(z / 128); } buf.push(z); };
let la = 0, lo = 0, edges = 0;
for (const [lat, lon] of pts) { const x = Math.round(lat * 1e5), y = Math.round(lon * 1e5); varint(x - la); varint(y - lo); la = x; lo = y; }
adj.forEach((list, u) => { const out = list.filter(([v]) => v > u); varint(out.length); for (const [v] of out) { varint(v - u); edges++; } });

function route(s, t) {
  const best = new Map([[s, 0]]), heap = [[dist(pts[s], pts[t]), 0, s]];
  const push = (x) => { heap.push(x); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return top; };
  while (heap.length) {
    const [, g, u] = pop();
    if (u === t) return g;
    if (g > best.get(u)) continue;
    for (const [v, d] of adj[u]) { const ng = g + d; if (ng < (best.get(v) ?? Infinity)) { best.set(v, ng); push([ng + dist(pts[v], pts[t]), ng, v]); } }
  }
  return null;
}

let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const pool = []; for (let i = 0; i < pts.length; i++) if (comp[i] === main) pool.push(i);
const rows = [], times = [];
for (let tries = 0; rows.length < 1000 && tries < 2_000_000; tries++) {
  const s = pool[Math.floor(rnd() * pool.length)];
  const near = pool[Math.floor(rnd() * pool.length)];
  const straight = dist(pts[s], pts[near]);
  if (straight < 200 || straight > 1000) continue;
  const t0 = performance.now(), d = route(s, near); times.push(performance.now() - t0);
  if (d !== null) rows.push({ straight, d });
}
const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(p * (a.length - 1))];
const ratio = rows.map((r) => r.d / r.straight), errMin = rows.map((r) => (r.d - r.straight * 1.3) / 1.25 / 60);
const share = (f) => `${Math.round((errMin.filter(f).length / errMin.length) * 100)}%`;
console.log('RESULT ' + JSON.stringify({
  nodes: pts.length, edges, street_km: Math.round(km), main_part: `${Math.round((sizes[main] / pts.length) * 100)}%`,
  gzip_MB: +(gzipSync(Buffer.from(buf), { level: 9 }).length / 1e6).toFixed(2),
  pairs: rows.length, route_over_straight_median: +q(ratio, 0.5).toFixed(2), p90: +q(ratio, 0.9).toFixed(2),
  under_by_over_2min: share((m) => m > 2), over_by_over_2min: share((m) => m < -2), within_1min: share((m) => Math.abs(m) <= 1),
  route_ms_median: +q(times, 0.5).toFixed(1), route_ms_p95: +q(times, 0.95).toFixed(1),
}));
