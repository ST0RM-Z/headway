import { MODES, type Mode, type Pattern, type Route, type Service, type Stop, type Timetable } from './types.ts';
import { dayNumToYmd, ymdToDayNum } from './time.ts';

/**
 * Compact JSON form of a Timetable. Per pattern, each trip block holds the first departure
 * (delta from the previous trip's) followed by the ride time to each next stop; dwell times are
 * stored only when some stop in the pattern has a non-zero dwell.
 */
export type WireTimetable = {
  v: 1;
  builtAt: string;
  serviceStart: string;
  serviceEnd: string;
  sources: { name: string; url: string; licence: string }[];
  stops: [id: string, name: string, lat: number, lon: number][];
  routes: [id: string, short: string, long: string, mode?: Mode][];
  services: { d: string; s: string; e: string }[];
  exceptions: Record<string, { add: number[]; remove: number[] }>;
  patterns: {
    r: number;
    h: string;
    s: number[];
    n: number;
    /** trips * stops.length numbers: [dep0Delta, ride_1..ride_{n-1}] per trip */
    t: number[];
    /** trips * (stops.length - 1) dwell seconds at stops 1..n-1; omitted when all zero */
    w?: number[];
    /** service index: a number when all trips share it, else one per trip */
    sv: number | number[];
  }[];
};

export function decodeTimetable(w: WireTimetable): Timetable {
  if (!w || w.v !== 1 || !Array.isArray(w.patterns) || !Array.isArray(w.stops)) {
    throw new Error('Unsupported or corrupt timetable file');
  }
  const stops: Stop[] = w.stops.map(([id, name, lat, lon]) => ({ id, name, lat, lon }));
  const routes: Route[] = w.routes.map(([id, short, long, mode]) => ({ id, short, long, mode: MODES.includes(mode as Mode) ? (mode as Mode) : 'bus' }));
  const services: Service[] = w.services.map((s) => ({
    days: [...s.d].map((c) => c === '1'),
    start: ymdToDayNum(s.s),
    end: ymdToDayNum(s.e),
  }));
  const exceptions = new Map<number, { add: number[]; remove: number[] }>();
  for (const [k, v] of Object.entries(w.exceptions ?? {})) exceptions.set(ymdToDayNum(k), v);

  const patterns: Pattern[] = [];
  const stopPatternLists: number[][] = stops.map(() => []);

  w.patterns.forEach((p, pi) => {
    const n = p.s.length;
    if (n < 2 || p.t.length !== p.n * n) throw new Error(`Corrupt pattern ${pi}`);
    if (p.w && p.w.length !== p.n * (n - 1)) throw new Error(`Corrupt pattern ${pi} dwell`);
    for (const si of p.s) if (!(si >= 0 && si < stops.length)) throw new Error(`Corrupt pattern ${pi} stop`);
    if (!(p.r >= 0 && p.r < routes.length)) throw new Error(`Corrupt pattern ${pi} route`);
    const arr = new Int32Array(p.n * n);
    const dep = new Int32Array(p.n * n);
    let prevFirst = 0;
    for (let k = 0; k < p.n; k++) {
      const base = k * n;
      prevFirst += p.t[base] as number;
      let t = prevFirst;
      arr[base] = t;
      dep[base] = t;
      for (let i = 1; i < n; i++) {
        t += p.t[base + i] as number;
        arr[base + i] = t;
        if (p.w) t += p.w[k * (n - 1) + (i - 1)] as number;
        dep[base + i] = t;
      }
    }
    const svc = new Int32Array(p.n);
    for (let k = 0; k < p.n; k++) {
      const v = typeof p.sv === 'number' ? p.sv : (p.sv[k] as number);
      if (!(v >= 0 && v < services.length)) throw new Error(`Corrupt pattern ${pi} service`);
      svc[k] = v;
    }
    patterns.push({
      route: p.r,
      headsign: p.h,
      stops: Int32Array.from(p.s),
      trips: p.n,
      arr,
      dep,
      svc,
      fifo: isFifo(arr, dep, p.n, n),
    });
    p.s.forEach((si, pos) => (stopPatternLists[si] as number[]).push(pi, pos));
  });

  return {
    builtAt: w.builtAt,
    serviceStart: ymdToDayNum(w.serviceStart),
    serviceEnd: ymdToDayNum(w.serviceEnd),
    sources: w.sources,
    stops,
    routes,
    patterns,
    services,
    exceptions,
    stopPatterns: stopPatternLists.map((l) => Int32Array.from(l)),
  };
}

/** Trips are sorted by first departure; FIFO holds when every column is non-decreasing too. */
export function isFifo(arr: Int32Array, dep: Int32Array, trips: number, n: number): boolean {
  for (let k = 1; k < trips; k++) {
    for (let i = 0; i < n; i++) {
      if (dep[k * n + i]! < dep[(k - 1) * n + i]! || arr[k * n + i]! < arr[(k - 1) * n + i]!) return false;
    }
  }
  return true;
}

export function encodeSummaryDate(dayNum: number): string {
  return dayNumToYmd(dayNum);
}
