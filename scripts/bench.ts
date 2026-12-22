// Usage: npm run bench  (needs public/data/timetable.json from `npm run data`)
import { readFileSync } from 'node:fs';
import { decodeTimetable } from '../src/core/wire.ts';
import { planTrip, NoNearbyStopsError } from '../src/core/raptor.ts';
import { midnightEpoch, ymdToDayNum } from '../src/core/time.ts';

const t0 = performance.now();
const tt = decodeTimetable(JSON.parse(readFileSync('public/data/timetable.json', 'utf8')));
console.log(`decode: ${(performance.now() - t0).toFixed(0)} ms, ${tt.stops.length} stops, ${tt.patterns.length} patterns`);

let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const day = midnightEpoch(ymdToDayNum(process.argv[2] ?? '2026-11-18'));
const times: number[] = [];
let found = 0, none = 0, empty = 0;
for (let i = 0; i < 300; i++) {
  const a = tt.stops[Math.floor(rnd() * tt.stops.length)]!;
  const b = tt.stops[Math.floor(rnd() * tt.stops.length)]!;
  const departAt = day + 6 * 3600 + Math.floor(rnd() * 15 * 3600);
  const s = performance.now();
  try {
    const r = planTrip(tt, { from: a, to: b, departAt });
    r.length ? found++ : empty++;
  } catch (e) {
    if (e instanceof NoNearbyStopsError) none++; else throw e;
  }
  times.push(performance.now() - s);
}
times.sort((x, y) => x - y);
const q = (p: number) => times[Math.min(times.length - 1, Math.floor(p * times.length))]!.toFixed(1);
console.log(`300 random trips: found ${found}, none ${empty}, no-stops ${none}`);
console.log(`ms  p50 ${q(0.5)}  p95 ${q(0.95)}  max ${times[times.length - 1]!.toFixed(1)}`);
