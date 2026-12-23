import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadTimetable, DataMissingError } from '../src/data.ts';

const demo = readFileSync('public/demo/timetable.json', 'utf8');
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
const missing = () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });

describe('loadTimetable', () => {
  it('falls back to the demo schedule when real data is not installed, and remembers it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => (u.includes('demo/') ? json(demo) : missing())));
    const tt = await loadTimetable();
    expect(tt.stops.length).toBeGreaterThan(0);
    expect(store.get('headway.schedule')).toBe('demo/timetable.json');
  });

  it('offline, reuses the demo schedule only if the demo was shown last time', async () => {
    store.set('headway.schedule', 'demo/timetable.json');
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { if (u.includes('demo/')) return json(demo); throw new TypeError('offline'); }));
    expect((await loadTimetable()).stops.length).toBeGreaterThan(0);
  });

  it('offline with no memory of the demo, never shows demo data in place of real data', async () => {
    vi.stubGlobal('fetch', vi.fn(async (u: string) => { if (u.includes('demo/')) return json(demo); throw new TypeError('offline'); }));
    await expect(loadTimetable()).rejects.toThrow(/Could not load the schedule/);
  });

  it('reports missing data when neither schedule exists', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => missing()));
    await expect(loadTimetable()).rejects.toBeInstanceOf(DataMissingError);
  });
});
