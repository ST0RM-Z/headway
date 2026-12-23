import { REPORTS_KEY, SERVICES } from '../config.ts';

/** A rider's own home, work and gym. Kept in the database under row level security: only that rider can read them. */
export type Kind = 'home' | 'work' | 'gym';
export const KINDS: { id: Kind; label: string }[] = [{ id: 'home', label: 'Home' }, { id: 'work', label: 'Work' }, { id: 'gym', label: 'Gym' }];
export type SavedPlace = { kind: Kind; name: string; lat: number; lon: number };
type Who = { access: string; uid: string };

const BASE = SERVICES.reports.url;
const NAME_MAX = 60;

/** The same box the database enforces: Ahmedabad and Gandhinagar. NaN and Infinity are never inside. */
export function inArea(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 22.7 && lat <= 23.4 && lon >= 72.2 && lon <= 73.0;
}

const headers = (s: Who, extra: Record<string, string> = {}): Record<string, string> => ({ apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}`, 'Content-Type': 'application/json', ...extra });
const isKind = (k: unknown): k is Kind => KINDS.some((x) => x.id === k);

/** Never throws: offline, signed out or a server error all mean "no places to show". */
export async function listSavedPlaces(s: Who): Promise<SavedPlace[]> {
  try {
    const r = await fetch(`${BASE}/rest/v1/saved_places?select=kind,name,lat,lon`, { headers: headers(s) });
    if (!r.ok) return [];
    const rows = (await r.json()) as unknown;
    if (!Array.isArray(rows)) return [];
    const order = (k: Kind): number => KINDS.findIndex((x) => x.id === k);
    return rows.filter((x): x is SavedPlace => !!x && isKind(x.kind) && typeof x.name === 'string' && typeof x.lat === 'number' && typeof x.lon === 'number' && inArea(x.lat, x.lon)).sort((a, b) => order(a.kind) - order(b.kind));
  } catch { return []; }
}

export async function saveSavedPlace(s: Who, p: SavedPlace): Promise<'ok' | 'outside' | 'error'> {
  const name = p.name.trim().slice(0, NAME_MAX);
  if (!name) return 'error';
  if (!inArea(p.lat, p.lon)) return 'outside';
  try {
    const r = await fetch(`${BASE}/rest/v1/saved_places?on_conflict=user_id,kind`, { method: 'POST', headers: headers(s, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify({ user_id: s.uid, kind: p.kind, name, lat: p.lat, lon: p.lon }) });
    return r.ok ? 'ok' : 'error';
  } catch { return 'error'; }
}

export async function clearSavedPlace(s: Who, kind: Kind): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/rest/v1/saved_places?user_id=eq.${encodeURIComponent(s.uid)}&kind=eq.${kind}`, { method: 'DELETE', headers: headers(s) });
    return r.ok;
  } catch { return false; }
}
