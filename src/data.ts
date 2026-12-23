import { decodeTimetable, type WireTimetable } from './core/index.ts';
import type { Timetable } from './core/types.ts';

export class DataMissingError extends Error {}
/** The request itself failed (offline or blocked), as opposed to the server saying the file is missing. */
export class NetworkError extends Error {}

const LAST_SOURCE = 'headway.schedule';
const REAL = 'data/timetable.json';
const DEMO = 'demo/timetable.json';

function remember(path: string): void { try { localStorage.setItem(LAST_SOURCE, path); } catch { /* private mode */ } }
function lastWasDemo(): boolean { try { return localStorage.getItem(LAST_SOURCE) === DEMO; } catch { return false; } }

/**
 * Loads the timetable. The service worker precaches it, so this works offline after the first visit.
 * A build with no real data falls back to the made-up demo timetable. Offline, that fallback is used only
 * when the demo is what this phone showed last time, so a real build never silently shows demo data.
 */
export async function loadTimetable(): Promise<Timetable> {
  try {
    const tt = await load(REAL);
    remember(REAL);
    return tt;
  } catch (e) {
    if (e instanceof DataMissingError || (e instanceof NetworkError && lastWasDemo())) {
      try {
        const tt = await load(DEMO);
        remember(DEMO);
        return tt;
      } catch (e2) {
        throw e instanceof DataMissingError ? e2 : e;
      }
    }
    throw e;
  }
}

async function load(path: string): Promise<Timetable> {
  const url = `${import.meta.env.BASE_URL}${path}`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new NetworkError('Could not load the schedule. Check your connection and try again.');
  }
  const type = res.headers.get('content-type') ?? '';
  // A dev server or SPA fallback answers a missing file with index.html and status 200.
  if (res.status === 404 || type.includes('text/html')) throw new DataMissingError('No schedule data is installed in this build.');
  if (!res.ok) throw new Error(`Could not load the schedule (error ${res.status}).`);
  let wire: WireTimetable;
  try {
    wire = (await res.json()) as WireTimetable;
    return decodeTimetable(wire);
  } catch {
    throw new Error('The schedule file is damaged. Reload to try again.');
  }
}
