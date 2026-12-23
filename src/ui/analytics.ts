import { REPORTS_KEY, SERVICES } from '../config.ts';

/**
 * Anonymous usage counts, so we can see what to fix. No cookies, no stored id, no location.
 * `session` is a random code made fresh every time the app opens and kept only in memory.
 * Off entirely when the phone says "Do Not Track".
 */
export type EventName = 'app_open' | 'search_empty' | 'trip_planned' | 'no_trip' | 'line_open' | 'ride_go';
type Row = { session_id: string; name: EventName; q?: string; ok?: boolean };

/** A random v4 id. Older phones without randomUUID get one made from random bytes, never a shared fixed code. */
export function newSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') crypto.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40; b[8] = (b[8]! & 0x3f) | 0x80;
  const x = Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
const session = newSessionId();
const off = (): boolean => typeof navigator !== 'undefined' && (navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1');

let queue: Row[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

/** Counts one thing that happened. `q` is the text of a search that found nothing, or the line id for line_open and ride_go. Never a place, a person or a position. */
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
