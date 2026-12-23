import type { LatLon } from '../core/types.ts';
import { distanceMetres } from '../core/geo.ts';
import { fold, normalize, withinOne } from '../core/search.ts';
import type { Found } from './geocode.ts';

type Row = [name: string, alt: string, lat: number, lon: number, where: string];
type Entry = { f: Found; words: string[] };

let loading: Promise<Entry[]> | null = null;

/** Loads the built-in list of named places (built at deploy time from OpenStreetMap). Empty when absent. */
function load(): Promise<Entry[]> {
  loading ??= fetch(`${import.meta.env.BASE_URL}places.json`)
    .then((r) => (r.ok && (r.headers.get('content-type') ?? '').includes('json') ? (r.json() as Promise<Row[]>) : []))
    .then((rows) => rows.map(([name, alt, lat, lon, where]) => ({ f: { name, detail: where, lat, lon }, words: fold(normalize(`${name} ${alt}`)).split(' ').filter(Boolean) })))
    .catch(() => []);
  return loading;
}

/** Every typed word must match the start of a name word (or be one typo away from it). */
export async function searchBuiltIn(text: string, near?: LatLon | null, limit = 6): Promise<Found[]> {
  const q = fold(normalize(text)).split(' ').filter(Boolean);
  if (!q.length || q.join('').length < 2) return [];
  const scored: { f: Found; s: number }[] = [];
  for (const e of await load()) {
    let s = 0;
    for (const t of q) {
      const exact = e.words.includes(t);
      const prefix = exact || e.words.some((w) => w.startsWith(t));
      const typo = !prefix && t.length >= 4 && e.words.some((w) => withinOne([...t], [...w]));
      if (!prefix && !typo) { s = -1; break; }
      s += exact ? 3 : prefix ? 2 : 1;
    }
    if (s < 0) continue;
    const d = near ? distanceMetres(near, e.f) : 0;
    scored.push({ f: e.f, s: s * 100 - Math.min(99, d / 500) - e.words.length * 2 });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.f);
}

/** Fetches the built-in place list ahead of time so place search works offline from the first visit. */
export function warmPlaces(): void {
  void load();
}
