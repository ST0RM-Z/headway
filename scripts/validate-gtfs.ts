// Checks a GTFS feed for the mistakes that quietly break a trip planner. Run before building data:
//   npm run validate:gtfs -- <gtfs-folder>
// It only reads the files; it never changes them.
import { loadCity } from '../cities/index.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTime, table, type Files } from './gtfs.ts';

/** The same box the app searches in. */
const { city: CITY } = loadCity(process.env.CITY);
const AREA = CITY.bounds;
export type Finding = { level: 'error' | 'warning'; message: string };

export function validateFeed(files: Files): Finding[] {
  const out: Finding[] = [];
  const err = (m: string): void => { out.push({ level: 'error', message: m }); };
  const warn = (m: string): void => { out.push({ level: 'warning', message: m }); };
  for (const f of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) if (!files[f]) err(`${f} is missing`);
  if (!files['calendar.txt'] && !files['calendar_dates.txt']) err('Needs calendar.txt or calendar_dates.txt');
  if (out.some((x) => x.level === 'error')) return out;

  let stops, routes, trips, st;
  try {
    stops = table('stops.txt', files['stops.txt']!, ['stop_id', 'stop_name', 'stop_lat', 'stop_lon']);
    routes = table('routes.txt', files['routes.txt']!, ['route_id']);
    trips = table('trips.txt', files['trips.txt']!, ['route_id', 'service_id', 'trip_id']);
    st = table('stop_times.txt', files['stop_times.txt']!, ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']);
  } catch (e) { err(e instanceof Error ? e.message : String(e)); return out; }

  const dupes = (name: string, ids: string[]): void => { const seen = new Set<string>(); for (const id of ids) { if (seen.has(id)) err(`${name}: duplicate id '${id}'`); seen.add(id); } };
  const stopIds = stops.rows.map((r) => r[stops.col('stop_id')]!);
  const routeIds = routes.rows.map((r) => r[routes.col('route_id')]!);
  const tripIds = trips.rows.map((r) => r[trips.col('trip_id')]!);
  dupes('stops.txt', stopIds); dupes('routes.txt', routeIds); dupes('trips.txt', tripIds);

  for (const r of stops.rows) {
    const id = r[stops.col('stop_id')]!, lat = Number(r[stops.col('stop_lat')]), lon = Number(r[stops.col('stop_lon')]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) { err(`stop ${id}: latitude or longitude is not a number`); continue; }
    if (lat < AREA.s || lat > AREA.n || lon < AREA.w || lon > AREA.e) warn(`stop ${id} (${r[stops.col('stop_name')]}) is outside ${CITY.coverage}`);
    if (!r[stops.col('stop_name')]?.trim()) err(`stop ${id}: no name`);
  }

  const stopSet = new Set(stopIds), routeSet = new Set(routeIds), tripSet = new Set(tripIds);
  const services = new Set<string>();
  for (const [name, f, cols] of [['calendar.txt', files['calendar.txt'], ['service_id', 'start_date', 'end_date']], ['calendar_dates.txt', files['calendar_dates.txt'], ['service_id', 'date']]] as const) {
    if (!f) continue;
    try {
      const t = table(name, f, [...cols]);
      for (const r of t.rows) {
        services.add(r[t.col('service_id')]!);
        if (name === 'calendar.txt' && r[t.col('start_date')]! > r[t.col('end_date')]!) err(`calendar.txt: service ${r[t.col('service_id')]} ends before it starts`);
      }
    } catch (e) { err(e instanceof Error ? e.message : String(e)); }
  }
  for (const r of trips.rows) {
    if (!routeSet.has(r[trips.col('route_id')]!)) err(`trip ${r[trips.col('trip_id')]} uses unknown route '${r[trips.col('route_id')]}'`);
    if (!services.has(r[trips.col('service_id')]!)) err(`trip ${r[trips.col('trip_id')]} uses unknown service '${r[trips.col('service_id')]}'`);
  }

  const byTrip = new Map<string, { seq: number; arr: number | null; dep: number | null; stop: string }[]>();
  for (const r of st.rows) {
    const trip = r[st.col('trip_id')]!, stop = r[st.col('stop_id')]!;
    if (!tripSet.has(trip)) { err(`stop_times: unknown trip '${trip}'`); continue; }
    if (!stopSet.has(stop)) err(`stop_times: trip ${trip} uses unknown stop '${stop}'`);
    let arr: number | null = null, dep: number | null = null;
    try { arr = parseTime(r[st.col('arrival_time')]!); dep = parseTime(r[st.col('departure_time')]!); } catch (e) { err(`trip ${trip}: ${e instanceof Error ? e.message : String(e)}`); }
    const list = byTrip.get(trip) ?? [];
    list.push({ seq: Number(r[st.col('stop_sequence')]), arr, dep, stop });
    byTrip.set(trip, list);
  }
  for (const id of tripIds) {
    const list = byTrip.get(id);
    if (!list || list.length < 2) { warn(`trip ${id} has fewer than two stops, so it can never be ridden`); continue; }
    list.sort((a, b) => a.seq - b.seq);
    let prev = -1;
    for (const x of list) {
      const a = x.arr ?? x.dep, d = x.dep ?? x.arr;
      if (a === null || d === null) { if (x === list[0] || x === list[list.length - 1]) err(`trip ${id}: first and last stops need times`); continue; }
      if (d < a) err(`trip ${id}: leaves stop ${x.stop} before it arrives`);
      if (a < prev) err(`trip ${id}: times go backwards at stop ${x.stop}`);
      prev = d;
    }
  }
  const used = new Set<string>(); for (const l of byTrip.values()) for (const x of l) used.add(x.stop);
  const unused = stopIds.filter((s) => !used.has(s)).length;
  if (unused > 0) warn(`${unused} stop${unused === 1 ? '' : 's'} not used by any trip`);
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  if (!dir) { console.error('Usage: npm run validate:gtfs -- <gtfs-folder>'); process.exit(2); }
  const files: Files = {};
  for (const f of ['stops', 'routes', 'trips', 'stop_times', 'calendar', 'calendar_dates']) { const p = join(dir, `${f}.txt`); if (existsSync(p)) files[`${f}.txt`] = readFileSync(p, 'utf8'); }
  const found = validateFeed(files);
  for (const f of found) console.log(`${f.level === 'error' ? 'ERROR  ' : 'warning'} ${f.message}`);
  const errors = found.filter((f) => f.level === 'error').length;
  console.log(errors === 0 ? `OK${found.length ? `, ${found.length} warning${found.length === 1 ? '' : 's'}` : ''}` : `${errors} error${errors === 1 ? '' : 's'}`);
  process.exit(errors === 0 ? 0 : 1);
}
