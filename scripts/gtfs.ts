import type { WireTimetable } from '../src/core/wire.ts';
import type { Mode } from '../src/core/types.ts';
import { dayNumToYmd, ymdToDayNum } from '../src/core/time.ts';

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQ = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (; i < text.length; i++) {
    const c = text[i] as string;
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

export type Table = { header: string[]; rows: string[][]; col: (name: string) => number };

export function table(file: string, text: string, required: string[]): Table {
  const rows = parseCsv(text);
  const header = (rows.shift() ?? []).map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  for (const r of required) if (col(r) < 0) throw new Error(`${file}: missing column '${r}'`);
  rows.forEach((r, i) => {
    if (r.length < header.length) throw new Error(`${file}: line ${i + 2} has ${r.length} fields, expected ${header.length}`);
  });
  return { header, rows, col };
}

/** "25:10:00" -> 90600; blank -> null. */
export function parseTime(s: string): number | null {
  const t = s.trim();
  if (!t) return null;
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(t);
  if (!m) throw new Error(`bad time '${s}'`);
  return +(m[1] as string) * 3600 + +(m[2] as string) * 60 + +(m[3] as string);
}

export type Files = { [name: string]: string | undefined };

export type BuildOptions = {
  /** Largest plausible gap between consecutive stops or dwell at a stop, in seconds. */
  maxStepSeconds?: number;
  builtAt?: string;
  sources: { name: string; url: string; licence: string }[];
};

export type BuildReport = {
  trips: number;
  patterns: number;
  stops: number;
  dropped: Record<string, number>;
  droppedTripIds: string[];
  /** Trips that were kept after their times were corrected, by reason. */
  adjusted: Record<string, number>;
  adjustedTripIds: string[];
};

/** Build the compact timetable from the text of a GTFS feed. */
export function buildWire(files: Files, opts: BuildOptions): { wire: WireTimetable; report: BuildReport } {
  const maxStep = opts.maxStepSeconds ?? 3 * 3600;
  const need = (n: string) => {
    const f = files[n];
    if (f === undefined) throw new Error(`GTFS feed is missing ${n}`);
    return f;
  };
  const stopsT = table('stops.txt', need('stops.txt'), ['stop_id', 'stop_name', 'stop_lat', 'stop_lon']);
  const routesT = table('routes.txt', need('routes.txt'), ['route_id']);
  const tripsT = table('trips.txt', need('trips.txt'), ['route_id', 'service_id', 'trip_id']);
  const stT = table('stop_times.txt', need('stop_times.txt'), ['trip_id', 'arrival_time', 'departure_time', 'stop_id', 'stop_sequence']);
  const calT = files['calendar.txt'] ? table('calendar.txt', files['calendar.txt'], ['service_id', 'monday', 'start_date', 'end_date']) : null;
  const cdT = files['calendar_dates.txt'] ? table('calendar_dates.txt', files['calendar_dates.txt'], ['service_id', 'date', 'exception_type']) : null;
  if (!calT && !cdT) throw new Error('GTFS feed needs calendar.txt or calendar_dates.txt');
  if (files['frequencies.txt']) throw new Error('frequencies.txt is not supported yet; refusing to build a timetable that would silently omit those trips');

  const dropped: Record<string, number> = {};
  const droppedIds: string[] = [];
  const adjusted: Record<string, number> = {};
  const adjustedIds: string[] = [];
  const drop = (reason: string, id: string) => {
    dropped[reason] = (dropped[reason] ?? 0) + 1;
    if (droppedIds.length < 20) droppedIds.push(`${id} (${reason})`);
  };

  // stops
  const stopIdx = new Map<string, number>();
  const wireStops: WireTimetable['stops'] = [];
  const sc = { id: stopsT.col('stop_id'), name: stopsT.col('stop_name'), lat: stopsT.col('stop_lat'), lon: stopsT.col('stop_lon') };
  for (const r of stopsT.rows) {
    const id = r[sc.id] as string;
    const lat = Number(r[sc.lat]);
    const lon = Number(r[sc.lon]);
    if (stopIdx.has(id) || !Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) continue;
    stopIdx.set(id, wireStops.length);
    wireStops.push([id, (r[sc.name] as string).trim(), Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5]);
  }

  // routes
  const routeIdx = new Map<string, number>();
  const wireRoutes: WireTimetable['routes'] = [];
  const rc = { id: routesT.col('route_id'), short: routesT.col('route_short_name'), long: routesT.col('route_long_name'), type: routesT.col('route_type'), agency: routesT.col('agency_id') };
  // Agency names decide BRTS and metro when route_type alone cannot (Janmarg buses are type 3).
  const agencyMode = new Map<string, Mode>();
  if (files['agency.txt']) {
    const aT = table('agency.txt', files['agency.txt'], []);
    const ac = { id: aT.col('agency_id'), name: aT.col('agency_name') };
    for (const a of aT.rows) {
      const name = ac.name >= 0 ? (a[ac.name] as string) : '';
      const m: Mode | null = /metro|mrts|rapid rail/i.test(name) ? 'metro' : /janmarg|brts|rapid transit/i.test(name) ? 'brts' : null;
      if (m) agencyMode.set(ac.id >= 0 ? (a[ac.id] as string) : '', m);
    }
  }
  const modeOf = (r: string[]): Mode => {
    const type = rc.type >= 0 ? Number((r[rc.type] as string).trim()) : 3;
    if (type === 0 || type === 1 || type === 2 || (type >= 400 && type < 500)) return 'metro'; // tram, subway, rail, metro (extended types)
    return agencyMode.get(rc.agency >= 0 ? (r[rc.agency] as string) : '') ?? 'bus';
  };
  for (const r of routesT.rows) {
    const id = r[rc.id] as string;
    if (routeIdx.has(id)) continue;
    routeIdx.set(id, wireRoutes.length);
    wireRoutes.push([id, rc.short >= 0 ? (r[rc.short] as string).trim() : '', rc.long >= 0 ? (r[rc.long] as string).trim() : '', modeOf(r)]);
  }

  // services
  const svcIdx = new Map<string, number>();
  const wireServices: WireTimetable['services'] = [];
  if (calT) {
    const c = { id: calT.col('service_id'), s: calT.col('start_date'), e: calT.col('end_date') };
    const dayCols = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => calT.col(d));
    for (const r of calT.rows) {
      const id = r[c.id] as string;
      if (svcIdx.has(id)) continue;
      svcIdx.set(id, wireServices.length);
      wireServices.push({ d: dayCols.map((ci) => (ci >= 0 && (r[ci] as string).trim() === '1' ? '1' : '0')).join(''), s: dayNumToYmd(ymdToDayNum(r[c.s] as string)), e: dayNumToYmd(ymdToDayNum(r[c.e] as string)) });
    }
  }
  const exceptions: WireTimetable['exceptions'] = {};
  if (cdT) {
    const c = { id: cdT.col('service_id'), d: cdT.col('date'), t: cdT.col('exception_type') };
    for (const r of cdT.rows) {
      const id = r[c.id] as string;
      if (!svcIdx.has(id)) {
        // A service defined only by calendar_dates: no weekly pattern, never active except on added dates.
        svcIdx.set(id, wireServices.length);
        wireServices.push({ d: '0000000', s: '2000-01-01', e: '2099-12-31' });
      }
      const date = dayNumToYmd(ymdToDayNum(r[c.d] as string));
      const ex = (exceptions[date] ??= { add: [], remove: [] });
      const si = svcIdx.get(id) as number;
      if ((r[c.t] as string).trim() === '1') ex.add.push(si);
      else if ((r[c.t] as string).trim() === '2') ex.remove.push(si);
    }
  }

  // trips
  type Trip = { id: string; route: number; svc: number; headsign: string };
  const trips = new Map<string, Trip>();
  const tc = { route: tripsT.col('route_id'), svc: tripsT.col('service_id'), id: tripsT.col('trip_id'), head: tripsT.col('trip_headsign') };
  for (const r of tripsT.rows) {
    const id = r[tc.id] as string;
    if (trips.has(id)) {
      drop('duplicate-trip', id);
      continue;
    }
    const route = routeIdx.get(r[tc.route] as string);
    const svc = svcIdx.get(r[tc.svc] as string);
    if (route === undefined) drop('unknown-route', id);
    else if (svc === undefined) drop('unknown-service', id);
    else trips.set(id, { id, route, svc, headsign: tc.head >= 0 ? (r[tc.head] as string).trim() : '' });
  }

  // stop_times grouped by trip
  const c = { trip: stT.col('trip_id'), arr: stT.col('arrival_time'), dep: stT.col('departure_time'), stop: stT.col('stop_id'), seq: stT.col('stop_sequence') };
  const byTrip = new Map<string, { seq: number; stop: number; arr: number | null; dep: number | null }[]>();
  const badTrips = new Set<string>();
  for (const r of stT.rows) {
    const tid = r[c.trip] as string;
    if (!trips.has(tid)) continue;
    const stop = stopIdx.get(r[c.stop] as string);
    if (stop === undefined) {
      badTrips.add(tid);
      continue;
    }
    let l = byTrip.get(tid);
    if (!l) byTrip.set(tid, (l = []));
    l.push({ seq: Number(r[c.seq]), stop, arr: parseTime(r[c.arr] as string), dep: parseTime(r[c.dep] as string) });
  }

  type Built = { trip: Trip; stops: number[]; arr: number[]; dep: number[] };
  const built: Built[] = [];
  for (const [tid, rows] of byTrip) {
    const trip = trips.get(tid) as Trip;
    if (badTrips.has(tid)) {
      drop('unknown-stop', tid);
      continue;
    }
    rows.sort((a, b) => a.seq - b.seq);
    if (rows.length < 2) {
      drop('too-few-stops', tid);
      continue;
    }
    // fill blanks: a missing arrival uses the departure and vice versa; then interpolate by index
    const known = rows.map((r) => r.dep ?? r.arr);
    const times: (number | null)[] = known.slice();
    const firstKnown = times.findIndex((t) => t !== null);
    if (firstKnown < 0) {
      drop('no-times', tid);
      continue;
    }
    for (let i = 0; i < times.length; i++) {
      if (times[i] !== null) continue;
      let lo = i - 1;
      while (lo >= 0 && times[lo] === null) lo--;
      let hi = i + 1;
      while (hi < times.length && known[hi] === null) hi++;
      if (lo < 0) times[i] = known[hi] as number;
      else if (hi >= times.length) times[i] = times[lo] as number;
      else times[i] = Math.round((times[lo] as number) + (((known[hi] as number) - (times[lo] as number)) * (i - lo)) / (hi - lo));
    }
    const arr: number[] = [];
    const dep: number[] = [];
    let ok = true;
    let reason = '';
    const fixes = new Set<string>();
    rows.forEach((r, i) => {
      const a = r.arr ?? (times[i] as number);
      const d = r.dep ?? (times[i] as number);
      if (d < a) fixes.add('left-before-arriving');
      arr.push(a);
      dep.push(Math.max(a, d));
    });
    for (let i = 1; i < rows.length; i++) {
      if ((arr[i] as number) < (dep[i - 1] as number)) {
        arr[i] = dep[i - 1] as number; // clamp non-monotone
        fixes.add('time-went-backwards');
      }
      if ((dep[i] as number) < (arr[i] as number)) dep[i] = arr[i] as number;
      if ((arr[i] as number) - (dep[i - 1] as number) > maxStep) {
        ok = false;
        reason = 'implausible-gap';
      }
      if ((dep[i] as number) - (arr[i] as number) > maxStep) {
        ok = false;
        reason = reason || 'implausible-dwell';
      }
    }
    if (!ok) {
      drop(reason, tid);
      continue;
    }
    for (const fix of fixes) {
      adjusted[fix] = (adjusted[fix] ?? 0) + 1;
      if (adjustedIds.length < 20) adjustedIds.push(`${tid} (${fix})`);
    }
    built.push({ trip, stops: rows.map((r) => r.stop), arr, dep });
  }

  // patterns
  const groups = new Map<string, Built[]>();
  for (const b of built) {
    const k = `${b.trip.route}|${b.trip.headsign}|${b.stops.join(',')}`;
    let l = groups.get(k);
    if (!l) groups.set(k, (l = []));
    l.push(b);
  }
  const patterns: WireTimetable['patterns'] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => (a.dep[0] as number) - (b.dep[0] as number) || a.trip.id.localeCompare(b.trip.id));
    const first = g[0] as Built;
    const n = first.stops.length;
    const t: number[] = [];
    const w: number[] = [];
    let anyDwell = false;
    let prev = 0;
    for (const b of g) {
      t.push((b.dep[0] as number) - prev);
      prev = b.dep[0] as number;
      for (let i = 1; i < n; i++) {
        t.push((b.arr[i] as number) - (b.dep[i - 1] as number));
        const dw = (b.dep[i] as number) - (b.arr[i] as number);
        w.push(dw);
        if (dw !== 0) anyDwell = true;
      }
    }
    const svcs = g.map((b) => b.trip.svc);
    patterns.push({
      r: first.trip.route,
      h: first.trip.headsign,
      s: first.stops,
      n: g.length,
      t,
      ...(anyDwell ? { w } : {}),
      sv: svcs.every((s) => s === svcs[0]) ? (svcs[0] as number) : svcs,
    });
  }
  patterns.sort((a, b) => a.r - b.r || a.h.localeCompare(b.h) || a.s.join().localeCompare(b.s.join()));

  // service window: the weekly calendar ranges plus every date added by calendar_dates. Services that exist
  // only in calendar_dates carry a placeholder range, which must not widen the window.
  const weekly = wireServices.filter((x) => x.d !== '0000000');
  const added = Object.entries(exceptions).filter(([, x]) => x.add.length > 0).map(([date]) => ymdToDayNum(date));
  const starts = [...weekly.map((x) => ymdToDayNum(x.s)), ...added];
  const ends = [...weekly.map((x) => ymdToDayNum(x.e)), ...added];
  if (!starts.length) throw new Error('GTFS feed has no service dates: nothing would ever run');
  const serviceStart = starts.reduce((a, b) => Math.min(a, b));
  const serviceEnd = ends.reduce((a, b) => Math.max(a, b));

  const wire: WireTimetable = {
    v: 1,
    builtAt: opts.builtAt ?? new Date().toISOString(),
    serviceStart: dayNumToYmd(serviceStart),
    serviceEnd: dayNumToYmd(serviceEnd),
    sources: opts.sources,
    stops: wireStops,
    routes: wireRoutes,
    services: wireServices,
    exceptions,
    patterns,
  };
  return { wire, report: { trips: built.length, patterns: patterns.length, stops: wireStops.length, dropped, droppedTripIds: droppedIds, adjusted, adjustedTripIds: adjustedIds } };
}
