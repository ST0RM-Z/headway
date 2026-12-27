import { REPORTS_KEY, SERVICES } from '../config.ts';

/**
 * Anonymous usage counts, so we can see what to fix. No cookies, no stored id, no location.
 * To count users, the phone keeps only the date it last opened the app (see countVisit).
 * `session` is a random code made fresh every time the app opens and kept only in memory.
 * Off entirely when the phone says "Do Not Track".
 */
export type EventName = 'app_open' | 'search_empty' | 'trip_planned' | 'no_trip' | 'line_open' | 'ride_go' | 'day_first' | 'week_first' | 'month_first' | 'first_ever';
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

const SEEN = 'headway.seen';
/** Whether this phone had used Headway before this page load. Read now, before the app writes anything. */
const usedBefore = ((): boolean => {
  try { return Object.keys(localStorage).some((k) => k.startsWith('headway.')); } catch { return false; }
})();

/** Monday of the week that holds `day` (YYYY-MM-DD). */
function weekOf(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** What one open adds to the daily, weekly and monthly user counts, given the date of the last counted open. */
export function visitEvents(last: string | null, today: string, returning: boolean): EventName[] {
  const prev = last && /^\d{4}-\d{2}-\d{2}$/.test(last) ? last : null;
  if (prev === today) return [];
  const out: EventName[] = ['day_first'];
  if (!prev || weekOf(prev) !== weekOf(today)) out.push('week_first');
  if (!prev || prev.slice(0, 7) !== today.slice(0, 7)) out.push('month_first');
  if (!prev && !returning) out.push('first_ever');
  return out;
}

/** Counts this phone once a day (India time). Waits for a connection, and counts nothing it cannot remember. */
export function countVisit(): void {
  if (off() || (typeof navigator !== 'undefined' && !navigator.onLine)) return;
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  try {
    const events = visitEvents(localStorage.getItem(SEEN), today, usedBefore);
    if (events.length === 0) return;
    localStorage.setItem(SEEN, today);
    events.forEach((name) => track(name));
  } catch { /* private mode: without a memory every open would look like a new person */ }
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

// An installed app can stay open for days, so coming back to it counts too.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushEvents(); else countVisit(); });
