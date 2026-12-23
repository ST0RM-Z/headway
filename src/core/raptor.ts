import type { Departure, Itinerary, LatLon, Leg, Mode, Pattern, Query, Route, Timetable } from './types.ts';
import { DETOUR_FACTOR, WALK_RADIUS_M, WALK_SPEED_MPS, distanceMetres, walkSeconds } from './geo.ts';
import { localParts, midnightEpoch, weekday } from './time.ts';

export class NoNearbyStopsError extends Error {
  readonly side: 'from' | 'to';
  constructor(side: 'from' | 'to') {
    super(side === 'from' ? 'No stops within walking distance of the start' : 'No stops within walking distance of the destination');
    this.name = 'NoNearbyStopsError';
    this.side = side;
  }
}

export const DEFAULT_MAX_TRANSFERS = 3;
/** Walk-only itineraries are offered when the straight-line distance is within this. */
export const WALK_ONLY_MAX_M = 1200;
const MAX_NEAR_STOPS = 12;
const INF = 0x3fffffff;
const CELL_DEG = 0.005; // ~550 m of latitude, ~510 m of longitude at Ahmedabad: >= the 400 m radius

export { WALK_RADIUS_M, WALK_SPEED_MPS, DETOUR_FACTOR };

// --------------------------------------------------------------------------------------------
// Per-timetable static data: spatial grid and transfer neighbours (built once, cached).

type Near = { stop: number; metres: number };

type Prepared = {
  grid: Map<number, number[]>;
  neighbours: (Near[] | undefined)[];
  /** pattern index -> virtual trips for one local day */
  virtual: (Virtual | undefined)[];
  virtualDay: number;
  activeCache: Map<number, Uint8Array>;
};

/** Trips of a pattern that can run in the window around a query day, sorted by (shifted) first departure. */
type Virtual = { trip: Int32Array; shift: Int32Array; count: number };

const preparedCache = new WeakMap<Timetable, Prepared>();

function cellKey(lat: number, lon: number): number {
  return Math.floor(lat / CELL_DEG) * 100000 + Math.floor(lon / CELL_DEG);
}

function prepare(tt: Timetable): Prepared {
  let p = preparedCache.get(tt);
  if (p) return p;
  const grid = new Map<number, number[]>();
  tt.stops.forEach((s, i) => {
    const k = cellKey(s.lat, s.lon);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  p = {
    grid,
    neighbours: new Array(tt.stops.length),
    virtual: new Array(tt.patterns.length),
    virtualDay: Number.NaN,
    activeCache: new Map(),
  };
  preparedCache.set(tt, p);
  return p;
}

function stopsNear(tt: Timetable, prep: Prepared, at: LatLon, radius: number, limit: number): Near[] {
  const ci = Math.floor(at.lat / CELL_DEG);
  const cj = Math.floor(at.lon / CELL_DEG);
  const out: Near[] = [];
  const ring = Math.max(1, Math.ceil(radius / 500)); // a cell is ~510 m wide, so wider radii scan more cells
  for (let di = -ring; di <= ring; di++) {
    for (let dj = -ring; dj <= ring; dj++) {
      const l = prep.grid.get((ci + di) * 100000 + (cj + dj));
      if (!l) continue;
      for (const si of l) {
        const s = tt.stops[si] as { lat: number; lon: number };
        const m = distanceMetres(at, s);
        if (m <= radius) out.push({ stop: si, metres: m });
      }
    }
  }
  out.sort((a, b) => a.metres - b.metres || a.stop - b.stop);
  return out.length > limit ? out.slice(0, limit) : out;
}

function neighboursOf(tt: Timetable, prep: Prepared, stop: number): Near[] {
  let n = prep.neighbours[stop];
  if (!n) {
    const s = tt.stops[stop] as LatLon;
    n = stopsNear(tt, prep, s, WALK_RADIUS_M, 40).filter((x) => x.stop !== stop);
    prep.neighbours[stop] = n;
  }
  return n;
}

// --------------------------------------------------------------------------------------------
// Service days

function activeServices(tt: Timetable, prep: Prepared, dayNum: number): Uint8Array {
  let a = prep.activeCache.get(dayNum);
  if (a) return a;
  a = new Uint8Array(tt.services.length);
  const wd = weekday(dayNum);
  tt.services.forEach((s, i) => {
    if (dayNum >= s.start && dayNum <= s.end && s.days[wd]) (a as Uint8Array)[i] = 1;
  });
  const ex = tt.exceptions.get(dayNum);
  if (ex) {
    for (const i of ex.remove) if (i >= 0 && i < a.length) a[i] = 0;
    for (const i of ex.add) if (i >= 0 && i < a.length) a[i] = 1;
  }
  prep.activeCache.set(dayNum, a);
  return a;
}

/** True if the schedule has data for this local day (the day itself, not the neighbours). */
export function isDayCovered(tt: Timetable, dayNum: number): boolean {
  return dayNum >= tt.serviceStart && dayNum <= tt.serviceEnd;
}

function virtualFor(tt: Timetable, prep: Prepared, pi: number, dayNum: number): Virtual {
  if (prep.virtualDay !== dayNum) {
    prep.virtual = new Array(tt.patterns.length);
    prep.virtualDay = dayNum;
  }
  let v = prep.virtual[pi];
  if (v) return v;
  const p = tt.patterns[pi] as Pattern;
  const n = p.stops.length;
  const trips: number[] = [];
  const shifts: number[] = [];
  const keys: number[] = [];
  for (const k of [-1, 0, 1]) {
    const act = activeServices(tt, prep, dayNum + k);
    for (let j = 0; j < p.trips; j++) {
      if (!act[p.svc[j] as number]) continue;
      // Yesterday's trips only matter if they are still running after midnight.
      if (k === -1 && (p.arr[j * n + n - 1] as number) < 86400) continue;
      trips.push(j);
      shifts.push(k * 86400);
      keys.push((p.dep[j * n] as number) + k * 86400);
    }
  }
  const order = trips.map((_, i) => i).sort((a, b) => (keys[a] as number) - (keys[b] as number) || a - b);
  v = {
    trip: Int32Array.from(order, (i) => trips[i] as number),
    shift: Int32Array.from(order, (i) => shifts[i] as number),
    count: order.length,
  };
  prep.virtual[pi] = v;
  return v;
}

/** Index of the earliest virtual trip departing position `pos` at or after `t`, or -1. */
function boardTrip(p: Pattern, v: Virtual, pos: number, t: number): number {
  const n = p.stops.length;
  if (p.fifo) {
    let lo = 0;
    let hi = v.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const d = (p.dep[(v.trip[mid] as number) * n + pos] as number) + (v.shift[mid] as number);
      if (d < t) lo = mid + 1;
      else hi = mid;
    }
    return lo < v.count ? lo : -1;
  }
  let best = -1;
  let bestDep = INF;
  for (let i = 0; i < v.count; i++) {
    const d = (p.dep[(v.trip[i] as number) * n + pos] as number) + (v.shift[i] as number);
    if (d >= t && d < bestDep) {
      bestDep = d;
      best = i;
    }
  }
  return best;
}

export function routeLabel(tt: Timetable, route: number): string {
  const r = tt.routes[route];
  return r ? r.short || r.long || r.id : '?';
}

// --------------------------------------------------------------------------------------------
// planTrip

export function planTrip(tt: Timetable, q: Query): Itinerary[] {
  if (!Number.isFinite(q.departAt)) throw new RangeError('departAt must be a finite number of epoch seconds');
  const prep = prepare(tt);
  const maxTransfers = Number.isFinite(q.maxTransfers) ? Math.min(6, Math.max(0, Math.floor(q.maxTransfers as number))) : DEFAULT_MAX_TRANSFERS;

  // Routes whose mode the person switched off are skipped everywhere in the scan.
  let blocked: Uint8Array | null = null;
  if (q.modes) {
    const on = new Set<Mode>(q.modes);
    if (tt.routes.some((r) => !on.has(r.mode))) blocked = Uint8Array.from(tt.routes, (r) => (on.has(r.mode) ? 0 : 1));
  }

  const reach = Number.isFinite(q.maxWalk) ? Math.min(3000, Math.max(100, q.maxWalk as number)) : WALK_RADIUS_M;
  const access = stopsNear(tt, prep, q.from, reach, MAX_NEAR_STOPS);
  if (!access.length) throw new NoNearbyStopsError('from');
  const egress = stopsNear(tt, prep, q.to, reach, MAX_NEAR_STOPS);
  if (!egress.length) throw new NoNearbyStopsError('to');

  const { dayNum, sec: t0 } = localParts(q.departAt);
  const midnight = midnightEpoch(dayNum);
  if (!isDayCovered(tt, dayNum)) return [];

  const nStops = tt.stops.length;
  const rounds = maxTransfers + 1;
  const tau: Int32Array[] = [];
  const rideTau: Int32Array[] = [];
  const rPat: Int32Array[] = [];
  const rTrip: Int32Array[] = [];
  const rFrom: Int32Array[] = [];
  const rTo: Int32Array[] = [];
  const wFrom: Int32Array[] = [];
  const mk = (fill: number) => new Int32Array(nStops).fill(fill);
  for (let k = 0; k <= rounds; k++) {
    tau.push(mk(INF));
    rideTau.push(mk(INF));
    rPat.push(mk(-1));
    rTrip.push(mk(-1));
    rFrom.push(mk(-1));
    rTo.push(mk(-1));
    wFrom.push(mk(-1));
  }

  const egressWalk = new Map<number, number>();
  for (const e of egress) egressWalk.set(e.stop, walkSeconds(e.metres));
  const accessWalk = new Map<number, number>();

  let marked: number[] = [];
  for (const a of access) {
    const w = walkSeconds(a.metres);
    accessWalk.set(a.stop, w);
    (tau[0] as Int32Array)[a.stop] = t0 + w;
    marked.push(a.stop);
  }

  let bestDest = INF; // earliest arrival at the destination point found so far
  const results: Itinerary[] = [];

  // Walking the whole way, when close enough.
  const direct = distanceMetres(q.from, q.to);
  if (direct <= WALK_ONLY_MAX_M) {
    const sec = walkSeconds(direct);
    results.push({
      legs: [{ kind: 'walk', from: q.from, to: q.to, seconds: sec }],
      departs: q.departAt,
      arrives: q.departAt + sec,
      transfers: 0,
    });
  }

  const qPos = new Int32Array(tt.patterns.length).fill(-1);

  for (let k = 1; k <= rounds; k++) {
    const prev = tau[k - 1] as Int32Array;
    const cur = tau[k] as Int32Array;
    cur.set(prev);
    const rt = rideTau[k] as Int32Array;
    const touched: number[] = [];
    for (const s of marked) {
      const sp = tt.stopPatterns[s] as Int32Array;
      for (let i = 0; i < sp.length; i += 2) {
        const pi = sp[i] as number;
        const pos = sp[i + 1] as number;
        if (qPos[pi] === -1) {
          qPos[pi] = pos;
          touched.push(pi);
        } else if (pos < (qPos[pi] as number)) qPos[pi] = pos;
      }
    }

    const improved: number[] = [];
    const improvedFlag = new Uint8Array(nStops);

    for (const pi of touched) {
      const startPos = qPos[pi] as number;
      qPos[pi] = -1;
      const p = tt.patterns[pi] as Pattern;
      if (blocked && blocked[p.route]) continue;
      const n = p.stops.length;
      const v = virtualFor(tt, prep, pi, dayNum);
      if (v.count === 0) continue;
      const improve = (s: number, a: number, cv: number, boardPos: number, i: number) => {
        if (a < (cur[s] as number) && a < bestDest) {
          cur[s] = a;
          rt[s] = a;
          (rPat[k] as Int32Array)[s] = pi;
          (rTrip[k] as Int32Array)[s] = cv;
          (rFrom[k] as Int32Array)[s] = boardPos;
          (rTo[k] as Int32Array)[s] = i;
          (wFrom[k] as Int32Array)[s] = -1;
          if (!improvedFlag[s]) {
            improvedFlag[s] = 1;
            improved.push(s);
          }
        }
      };
      if (!p.fifo) {
        // Trips can overtake each other, so the earliest-departing trip is not always the one that
        // arrives first. Try every trip, boarded at the earliest stop it can be caught at.
        for (let cv = 0; cv < v.count; cv++) {
          const trip = v.trip[cv] as number;
          const shift = v.shift[cv] as number;
          let boardAt = -1;
          for (let i = startPos; i < n - 1; i++) {
            const tp = prev[p.stops[i] as number] as number;
            if (tp < INF && tp <= (p.dep[trip * n + i] as number) + shift) {
              boardAt = i;
              break;
            }
          }
          if (boardAt < 0) continue;
          for (let i = boardAt + 1; i < n; i++) improve(p.stops[i] as number, (p.arr[trip * n + i] as number) + shift, cv, boardAt, i);
        }
        continue;
      }
      let cv = -1;
      let boardPos = -1;
      for (let i = startPos; i < n; i++) {
        const s = p.stops[i] as number;
        if (cv >= 0) improve(s, (p.arr[(v.trip[cv] as number) * n + i] as number) + (v.shift[cv] as number), cv, boardPos, i);
        const tp = prev[s] as number;
        if (tp < INF && i < n - 1) {
          const curDep = cv >= 0 ? (p.dep[(v.trip[cv] as number) * n + i] as number) + (v.shift[cv] as number) : INF;
          if (cv < 0 || tp <= curDep) {
            const nv = boardTrip(p, v, i, tp);
            if (nv >= 0) {
              const nd = (p.dep[(v.trip[nv] as number) * n + i] as number) + (v.shift[nv] as number);
              if (cv < 0 || nd < curDep) {
                cv = nv;
                boardPos = i;
              }
            }
          }
        }
      }
    }

    // Walking transfers from stops reached by a ride this round.
    for (const s of improved.slice()) {
      const base = rt[s] as number;
      for (const nb of neighboursOf(tt, prep, s)) {
        const a = base + walkSeconds(nb.metres);
        if (a < (cur[nb.stop] as number) && a < bestDest) {
          cur[nb.stop] = a;
          (wFrom[k] as Int32Array)[nb.stop] = s;
          if (!improvedFlag[nb.stop]) {
            improvedFlag[nb.stop] = 1;
            improved.push(nb.stop);
          }
        }
      }
    }
    marked = improved;

    // Best arrival at the destination point after this round.
    let bestHere = INF;
    let bestStop = -1;
    for (const e of egress) {
      const a = (cur[e.stop] as number) + (egressWalk.get(e.stop) as number);
      if ((cur[e.stop] as number) < INF && a < bestHere) {
        bestHere = a;
        bestStop = e.stop;
      }
    }
    if (bestStop >= 0 && bestHere < bestDest) {
      bestDest = bestHere;
      const it = reconstruct(tt, q, k, bestStop, { rPat, rTrip, rFrom, rTo, wFrom }, accessWalk, egress, dayNum, midnight, prep);
      if (it) results.push(it);
    }
    if (!marked.length) break;
  }

  // Pareto filter: keep an option only if no other is both no later and no more transfers.
  const kept = results.filter(
    (a, i) => !results.some((b, j) => j !== i && b.arrives <= a.arrives && b.transfers <= a.transfers && (b.arrives < a.arrives || b.transfers < a.transfers)),
  );
  kept.sort((a, b) => a.arrives - b.arrives || a.transfers - b.transfers);
  return kept;
}

type Parents = { rPat: Int32Array[]; rTrip: Int32Array[]; rFrom: Int32Array[]; rTo: Int32Array[]; wFrom: Int32Array[] };

function reconstruct(
  tt: Timetable,
  q: Query,
  round: number,
  destStop: number,
  par: Parents,
  accessWalk: Map<number, number>,
  egress: Near[],
  dayNum: number,
  midnight: number,
  prep: Prepared,
): Itinerary | null {
  const legs: Leg[] = [];
  const eg = egress.find((e) => e.stop === destStop) as Near;
  const destPt = tt.stops[destStop] as LatLon;
  legs.push({ kind: 'walk', from: { lat: destPt.lat, lon: destPt.lon }, to: q.to, seconds: walkSeconds(eg.metres), fromStop: destStop });

  let s = destStop;
  let k = round;
  let mustRide = false;
  let guard = 0;
  while (guard++ < 100) {
    if (!mustRide) while (k > 0 && ((par.rPat[k] as Int32Array)[s] as number) < 0 && ((par.wFrom[k] as Int32Array)[s] as number) < 0) k--;
    if (k === 0) {
      const sp = tt.stops[s] as LatLon;
      legs.push({ kind: 'walk', from: q.from, to: { lat: sp.lat, lon: sp.lon }, seconds: accessWalk.get(s) ?? 0, toStop: s });
      break;
    }
    const wf = (par.wFrom[k] as Int32Array)[s] as number;
    if (!mustRide && wf >= 0) {
      const a = tt.stops[wf] as LatLon;
      const b = tt.stops[s] as LatLon;
      legs.push({
        kind: 'walk',
        from: { lat: a.lat, lon: a.lon },
        to: { lat: b.lat, lon: b.lon },
        seconds: walkSeconds(distanceMetres(a, b)),
        fromStop: wf,
        toStop: s,
      });
      s = wf;
      mustRide = true;
      continue;
    }
    const pi = (par.rPat[k] as Int32Array)[s] as number;
    if (pi < 0) return null;
    const p = tt.patterns[pi] as Pattern;
    const n = p.stops.length;
    const v = virtualFor(tt, prep, pi, dayNum);
    const cv = (par.rTrip[k] as Int32Array)[s] as number;
    const from = (par.rFrom[k] as Int32Array)[s] as number;
    const to = (par.rTo[k] as Int32Array)[s] as number;
    const trip = v.trip[cv] as number;
    const shift = v.shift[cv] as number;
    legs.push({
      kind: 'ride',
      route: p.route,
      mode: (tt.routes[p.route] as Route).mode,
      routeName: routeLabel(tt, p.route),
      headsign: p.headsign,
      fromStop: p.stops[from] as number,
      toStop: p.stops[to] as number,
      stops: Array.from(p.stops.subarray(from, to + 1)),
      departs: midnight + (p.dep[trip * n + from] as number) + shift,
      arrives: midnight + (p.arr[trip * n + to] as number) + shift,
    });
    s = p.stops[from] as number;
    k--;
    mustRide = false;
  }
  legs.reverse();
  const rides = legs.filter((l) => l.kind === 'ride');
  const first = rides[0];
  const last = rides[rides.length - 1];
  if (!first || !last || first.kind !== 'ride' || last.kind !== 'ride') return null;
  const accessSec = legs[0]?.kind === 'walk' ? legs[0].seconds : 0;
  const egressSec = legs[legs.length - 1]?.kind === 'walk' ? (legs[legs.length - 1] as { seconds: number }).seconds : 0;
  // A zero-second walk (standing at the stop) is not worth showing.
  const shown = legs.filter((l) => !(l.kind === 'walk' && l.seconds === 0));
  return { legs: shown, departs: first.departs - accessSec, arrives: last.arrives + egressSec, transfers: rides.length - 1 };
}

// --------------------------------------------------------------------------------------------
// Departures board

/** Next scheduled departures from a stop at or after `after` (epoch seconds). */
export function nextDepartures(tt: Timetable, stop: number, after: number, limit = 10): Departure[] {
  const sp = tt.stopPatterns[stop];
  if (!sp || !Number.isFinite(after)) return [];
  const prep = prepare(tt);
  const { dayNum } = localParts(after);
  const midnight = midnightEpoch(dayNum);
  const t = after - midnight;
  const cand: Departure[] = [];
  for (let i = 0; i < sp.length; i += 2) {
    const pi = sp[i] as number;
    const pos = sp[i + 1] as number;
    const p = tt.patterns[pi] as Pattern;
    const n = p.stops.length;
    if (pos >= n - 1) continue; // cannot board at the last stop
    const v = virtualFor(tt, prep, pi, dayNum);
    const name = routeLabel(tt, p.route);
    if (p.fifo) {
      let at = boardTrip(p, v, pos, t);
      for (let c = 0; at >= 0 && at < v.count && c < limit; at++, c++) {
        const d = (p.dep[(v.trip[at] as number) * n + pos] as number) + (v.shift[at] as number);
        cand.push({ route: p.route, mode: (tt.routes[p.route] as Route).mode, routeName: name, headsign: p.headsign, departs: midnight + d, pattern: pi });
      }
    } else {
      const ds: number[] = [];
      for (let at = 0; at < v.count; at++) {
        const d = (p.dep[(v.trip[at] as number) * n + pos] as number) + (v.shift[at] as number);
        if (d >= t) ds.push(d);
      }
      ds.sort((a, b) => a - b);
      for (const d of ds.slice(0, limit)) cand.push({ route: p.route, mode: (tt.routes[p.route] as Route).mode, routeName: name, headsign: p.headsign, departs: midnight + d, pattern: pi });
    }
  }
  cand.sort((a, b) => a.departs - b.departs || a.routeName.localeCompare(b.routeName) || a.headsign.localeCompare(b.headsign));
  return cand.slice(0, limit);
}

/**
 * Scheduled times (epoch seconds) at every stop of the trip that leaves `pos` of `pattern` at `departs`.
 * `now` picks the service day, the same one `nextDepartures` used. Returns null when no trip matches.
 */
export function tripStopTimes(tt: Timetable, pattern: number, pos: number, departs: number, now: number): number[] | null {
  const p = tt.patterns[pattern];
  if (!p || pos < 0 || pos >= p.stops.length) return null;
  const n = p.stops.length;
  const prep = prepare(tt);
  const { dayNum } = localParts(now);
  const midnight = midnightEpoch(dayNum);
  const v = virtualFor(tt, prep, pattern, dayNum);
  for (let at = 0; at < v.count; at++) {
    const trip = v.trip[at] as number;
    const shift = v.shift[at] as number;
    if (midnight + (p.dep[trip * n + pos] as number) + shift !== departs) continue;
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(midnight + (i < pos ? (p.arr[trip * n + i] as number) : i === pos ? (p.dep[trip * n + i] as number) : (p.arr[trip * n + i] as number)) + shift);
    return out;
  }
  return null;
}
