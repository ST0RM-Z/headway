import { decodeTimetable, type WireTimetable } from './core/index.ts';
import type { Timetable } from './core/types.ts';

export class DataMissingError extends Error {}

/** Loads the timetable. The service worker precaches it, so this works offline after the first visit. */
export async function loadTimetable(): Promise<Timetable> {
  try {
    return await load('data/timetable.json');
  } catch (e) {
    // No real data in this build: fall back to the made-up demo timetable so the app can be tried.
    if (e instanceof DataMissingError) return load('demo/timetable.json');
    throw e;
  }
}

async function load(path: string): Promise<Timetable> {
  const url = `${import.meta.env.BASE_URL}${path}`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('Could not load the schedule. Check your connection and try again.');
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
