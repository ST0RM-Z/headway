import { CITY } from '@city';
import type { LatLon } from '../core/types.ts';
import { AREA, SERVICES } from '../config.ts';

/** A real-world place found by name (not a transit stop). */
export type Found = { name: string; detail: string; lat: number; lon: number };

// Photon (komoot) geocoder over OpenStreetMap data: free, no key, CORS enabled. Fair use only:
// one request per pause in typing, results kept in memory, never sent unless the person types.
const API = SERVICES.photon.url;
const cache = new Map<string, Found[]>();
let inflight: AbortController | null = null;

function inArea(p: LatLon): boolean {
  return p.lon >= AREA.w && p.lon <= AREA.e && p.lat >= AREA.s && p.lat <= AREA.n;
}

type Feature = { geometry?: { coordinates?: number[] }; properties?: Record<string, string | undefined> };

function describe(f: Feature): Found | null {
  const c = f.geometry?.coordinates;
  const p = f.properties ?? {};
  if (!c || c.length < 2 || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const at = { lat: c[1] as number, lon: c[0] as number };
  if (!inArea(at)) return null;
  const name = p.name ?? p.street ?? p.district ?? null;
  if (!name) return null;
  const detail = [p.name ? p.street : undefined, p.district ?? p.locality, p.city].filter((x, i, a): x is string => !!x && x !== name && a.indexOf(x) === i).slice(0, 2).join(', ');
  return { name, detail, ...at };
}

/** Looks places up by name inside the Ahmedabad area. Resolves [] on any failure (offline, blocked, slow). */
export async function searchPlaces(text: string, near?: LatLon | null): Promise<Found[]> {
  const q = text.trim();
  if (q.length < 3) return [];
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  inflight?.abort();
  const ctl = (inflight = new AbortController());
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    // Only a rounded position (about 1 km) is ever sent, and only to rank nearer places first.
    const c = near && inArea(near) ? { lat: Math.round(near.lat * 100) / 100, lon: Math.round(near.lon * 100) / 100 } : CITY.centre;
    const url = `${API}/api/?q=${encodeURIComponent(q)}&limit=8&lang=en&lat=${c.lat}&lon=${c.lon}&bbox=${AREA.w},${AREA.s},${AREA.e},${AREA.n}`;
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return [];
    const data = (await res.json()) as { features?: Feature[] };
    const seen = new Set<string>();
    const out: Found[] = [];
    for (const f of data.features ?? []) {
      const d = describe(f);
      if (!d) continue;
      const k = `${d.name}|${d.detail}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(d);
      if (out.length === 5) break;
    }
    cache.set(key, out);
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Second opinion from OpenStreetMap's own search (Nominatim). Its usage policy forbids search-as-you-type,
 * so this runs only when the person taps "Search more", at most once per tap.
 */
export async function searchMore(text: string): Promise<Found[]> {
  const q = text.trim();
  if (q.length < 2) return [];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const url = `${SERVICES.nominatim.url}/search?format=jsonv2&limit=6&countrycodes=in&accept-language=en&viewbox=${AREA.w},${AREA.n},${AREA.e},${AREA.s}&bounded=1&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) return [];
    const rows = (await res.json()) as { lat: string; lon: string; name?: string; display_name?: string }[];
    const out: Found[] = [];
    for (const r of rows) {
      const at = { lat: Number(r.lat), lon: Number(r.lon) };
      if (!Number.isFinite(at.lat) || !Number.isFinite(at.lon) || !inArea(at)) continue;
      const parts = (r.display_name ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const name = r.name || parts[0];
      if (!name) continue;
      out.push({ name, detail: parts.slice(1, 3).join(', '), ...at });
    }
    return out;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/** Names a dropped pin ("Sola Road, Ghatlodia"). Resolves null when unavailable. */
export async function nameSpot(at: LatLon): Promise<string | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch(`${API}/reverse?lat=${at.lat}&lon=${at.lon}&lang=en&limit=1`, { signal: ctl.signal });
    if (!res.ok) return null;
    const f = ((await res.json()) as { features?: Feature[] }).features?.[0];
    const p = f?.properties ?? {};
    const parts = [p.name ?? p.street, p.district ?? p.locality].filter((x, i, a): x is string => !!x && a.indexOf(x) === i);
    return parts.length ? parts.slice(0, 2).join(', ') : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
