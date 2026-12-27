import { REPORTS_KEY, SERVICES } from '../config.ts';

/** How full one bus or train is, from the riders on it in the last 15 minutes. */
export type Crowd = { level: number; riders: number; age: number; stop: string | null };

const LEVELS = ['Plenty of room', 'Seats left', 'Standing only', 'Packed'];
const ANSWERED = 'headway.answered';

export function crowdText(c: Crowd, mode: string): string {
  const word = LEVELS[Math.min(LEVELS.length, Math.max(1, Math.round(c.level))) - 1]!;
  const ago = c.age < 60 ? 'just now' : `${Math.round(c.age / 60)} min ago`;
  // A train's coaches fill differently, so say whose view this is.
  return `${word} · ${c.riders} rider${c.riders === 1 ? '' : 's'}${mode === 'metro' ? ' (their coach)' : ''} · ${ago}`;
}

/** Status for up to 10 trips. Empty when offline, unreachable, or nobody has answered lately. */
export async function fetchCrowding(keys: string[]): Promise<Record<string, Crowd>> {
  if (keys.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) return {};
  try {
    const res = await fetch(`${SERVICES.reports.url}/rest/v1/rpc/trip_crowding`, { method: 'POST', headers: { apikey: REPORTS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_trips: keys.slice(0, 10) }) });
    if (!res.ok) return {};
    const body = (await res.json()) as unknown;
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, Crowd>) : {};
  } catch {
    return {};
  }
}

function answeredRides(): Record<string, number> {
  try { return (JSON.parse(localStorage.getItem(ANSWERED) ?? '') as Record<string, number>) ?? {}; } catch { return {}; }
}

/** True once this phone has answered, or said "Not now", for this ride. */
export function wasAsked(trip: string): boolean {
  return trip in answeredRides();
}

/** Remembers the ride for a day, only on this phone. */
export function markAsked(trip: string, now = Date.now()): void {
  const kept = Object.entries(answeredRides()).filter(([, at]) => now - at < 86_400_000);
  try { localStorage.setItem(ANSWERED, JSON.stringify({ ...Object.fromEntries(kept), [trip]: now })); } catch { /* private mode: may be asked again */ }
}
