import { REPORTS_KEY, SERVICES } from '../config.ts';

/**
 * Anonymous usage counts, so we can see what to fix. No cookies, no stored id, no location.
 * `session` is a random code made fresh every time the app opens and kept only in memory.
 * Off entirely when the phone says "Do Not Track".
 */
export type EventName = 'app_open' | 'search_empty' | 'trip_planned' | 'no_trip' | 'line_open' | 'ride_go';
type Row = { session_id: string; name: EventName; q?: string; ok?: boolean };

const session = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000';
const off = (): boolean => typeof navigator !== 'undefined' && (navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1');

let queue: Row[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** Counts one thing that happened. `q` is only ever the text of a search that found nothing. */
export function track(name: EventName, extra: { q?: string; ok?: boolean } = {}): void {
  if (off()) return;
  const q = extra.q?.trim().slice(0, 60);
  queue.push({ session_id: session, name, ...(q ? { q } : {}), ...(extra.ok !== undefined ? { ok: extra.ok } : {}) });
  if (queue.length > 50) queue = queue.slice(-50);
  if (!timer) timer = setTimeout(() => void flushEvents(), 4000);
}

export async function flushEvents(): Promise<void> {
  clearTimeout(timer);
  timer = undefined;
  if (queue.length === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  const batch = queue;
  queue = [];
  try {
    const res = await fetch(`${SERVICES.reports.url}/rest/v1/events`, {
      method: 'POST', keepalive: true,
      headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${REPORTS_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(batch),
    });
    if (!res.ok && res.status >= 500) queue = batch.concat(queue).slice(-50);
  } catch {
    queue = batch.concat(queue).slice(-50);
  }
}

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushEvents(); });
