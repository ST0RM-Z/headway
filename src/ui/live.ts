import { REPORTS_KEY, SERVICES } from '../config.ts';
import type { LatLon } from '../core/types.ts';
import { snapToRoute } from '../core/index.ts';
import { token } from './account.ts';

/**
 * Live bus position from riders. A rider who switches sharing on sends only "metres along the route"
 * for one trip, never coordinates. The server turns everyone's latest value into one position per bus.
 */
const BASE = SERVICES.reports.url;
export const tripKey = (routeId: string, pattern: number, firstStopEpoch: number): string => `${routeId}|${pattern}|${firstStopEpoch}`.slice(0, 80);

export type BusFix = { progress: number; riders: number; age: number };

/** Resolves with the position (or null when nobody shares). Throws when the server could not be reached, so callers can back off. */
export async function fetchBus(key: string): Promise<BusFix | null> {
  const r = await fetch(`${BASE}/rest/v1/rpc/bus_position`, { method: 'POST', headers: { apikey: REPORTS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_trip: key }) });
  if (!r.ok) throw new Error(`bus_position ${r.status}`);
  const j = await r.json() as BusFix | null;
  return j && typeof j.progress === 'number' ? j : null;
}

export async function send(key: string, progress: number): Promise<void> {
  const s = await token();
  if (!s) return;
  try {
    await fetch(`${BASE}/rest/v1/live_pings?on_conflict=user_id`, { method: 'POST', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: s.uid, trip_key: key, progress: Math.round(progress) }) });
  } catch { /* offline: the next fix tries again */ }
}

export async function remove(key: string): Promise<void> {
  const s = await token();
  if (!s) return;
  try { await fetch(`${BASE}/rest/v1/live_pings?user_id=eq.${s.uid}&trip_key=eq.${encodeURIComponent(key)}`, { method: 'DELETE', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}` }, keepalive: true }); } catch { /* the server purges old rows anyway */ }
}

export type Sharing = { stop: () => void; onState: (fn: (s: 'waiting' | 'sharing' | 'off-route' | 'denied') => void) => void };

/**
 * Starts sharing: watches this phone's position, snaps it to the route and sends the distance along it.
 * `stop()` ends the watch and deletes this rider's row for the trip.
 */
export function startSharing(key: string, route: LatLon[]): Sharing {
  let last = 0, ended = false;
  let listener: (s: 'waiting' | 'sharing' | 'off-route' | 'denied') => void = () => {};
  const id = navigator.geolocation?.watchPosition((pos) => {
    if (ended) return;
    if (pos.coords.accuracy > 100) { listener('waiting'); return; }
    const { along, off } = snapToRoute(route, { lat: pos.coords.latitude, lon: pos.coords.longitude });
    if (off > 150) { listener('off-route'); return; }
    listener('sharing');
    if (Date.now() - last < 10_000) return;
    last = Date.now();
    void send(key, along);
  }, (e) => { if (e.code === e.PERMISSION_DENIED) listener('denied'); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  return {
    stop: () => { if (ended) return; ended = true; if (id !== undefined) navigator.geolocation.clearWatch(id); void remove(key); },
    onState: (fn) => { listener = fn; },
  };
}
