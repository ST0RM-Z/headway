// Builds public/places.json: named places in the city's area (societies, malls, hospitals, colleges,
// areas, stations...) from OpenStreetMap, so place search works offline and without a third-party geocoder.
// Runs at deploy time (Vercel can reach Overpass). Never fails the build: no file means the app falls back to
// online search. Data (c) OpenStreetMap contributors, ODbL; the app shows the attribution.
import { loadCity } from '../cities/index.ts';
import { writeFileSync, mkdirSync } from 'node:fs';

const { bounds } = loadCity(process.env.CITY).city;
const BBOX = [bounds.s, bounds.w, bounds.n, bounds.e].join(',');
const Q = `[out:json][timeout:180];(
nwr["name"]["place"~"^(suburb|neighbourhood|quarter|village|town|locality|hamlet|city_block)$"](${BBOX});
nwr["name"]["amenity"~"^(hospital|clinic|school|college|university|bank|restaurant|cafe|cinema|place_of_worship|bus_station|marketplace|police|library|theatre|fuel|pharmacy|townhall|fast_food|post_office)$"](${BBOX});
nwr["name"]["shop"~"^(mall|supermarket|department_store)$"](${BBOX});
nwr["name"]["building"~"^(apartments|residential|commercial|retail|office|hotel|dormitory)$"](${BBOX});
nwr["name"]["landuse"~"^(residential|commercial|retail)$"](${BBOX});
nwr["name"]["tourism"](${BBOX});
nwr["name"]["leisure"~"^(park|stadium|sports_centre|garden)$"](${BBOX});
nwr["name"]["railway"~"^(station|halt)$"](${BBOX});
nwr["name"]["office"](${BBOX});
);out center tags;`;
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
// Overpass refuses anonymous clients (HTTP 406), so say who is asking.
const HEADERS = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': 'headway-build/0.1 (+https://github.com/ST0RM-Z/headway)' };

type El = { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> };

export function compact(elements: El[]): [string, string, number, number, string][] {
  const seen = new Set<string>();
  const out: [string, string, number, number, string][] = [];
  for (const e of elements) {
    const t = e.tags ?? {};
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (!t.name || lat === undefined || lon === undefined) continue;
    const where = t['addr:suburb'] ?? t['addr:neighbourhood'] ?? t['addr:street'] ?? '';
    const alt = [t['name:en'], t['name:gu'], t['name:hi'], t.alt_name, t.old_name].filter((x): x is string => !!x && x !== t.name).join(' ');
    const k = `${t.name}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([t.name, alt, Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, where]);
  }
  return out;
}

async function main(): Promise<void> {
  for (const url of MIRRORS) {
    try {
      const res = await fetch(url, { method: 'POST', body: `data=${encodeURIComponent(Q)}`, headers: HEADERS, signal: AbortSignal.timeout(200_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = compact(((await res.json()) as { elements: El[] }).elements);
      if (rows.length < 500) throw new Error(`only ${rows.length} places`);
      mkdirSync('public', { recursive: true });
      writeFileSync('public/places.json', JSON.stringify(rows));
      console.log(`places: ${rows.length} named places written from ${new URL(url).host}`);
      return;
    } catch (e) {
      console.warn(`places: ${new URL(url).host} failed (${(e as Error).message})`);
    }
  }
  console.warn('places: none written; the app will use online place search only');
}
if (process.argv[1]?.endsWith('build-places.ts')) await main();
