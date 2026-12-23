import type { LatLon } from './types.ts';

/** Flat-earth maths is exact enough over a city: metres per degree at Ahmedabad's latitude. */
const M_LAT = 111_000;
const M_LON = 102_000;

const dist = (a: LatLon, b: LatLon): number => Math.hypot((a.lat - b.lat) * M_LAT, (a.lon - b.lon) * M_LON);

/** Running distance in metres along a line of points: cum[i] is the distance from the first point to point i. */
export function cumulative(pts: LatLon[]): number[] {
  const out = [0];
  for (let i = 1; i < pts.length; i++) out.push(out[i - 1]! + dist(pts[i - 1]!, pts[i]!));
  return out;
}

/**
 * Where a position falls along a route: `along` is metres from the start, `off` is how far the position is from the line.
 * Only `along` ever leaves the phone, never the coordinates.
 */
export function snapToRoute(pts: LatLon[], at: LatLon): { along: number; off: number } {
  const cum = cumulative(pts);
  let best = { along: 0, off: Infinity };
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i]!, b = pts[i + 1]!;
    const ax = 0, ay = 0, bx = (b.lon - a.lon) * M_LON, by = (b.lat - a.lat) * M_LAT;
    const px = (at.lon - a.lon) * M_LON, py = (at.lat - a.lat) * M_LAT;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / len2));
    const off = Math.hypot(px - t * bx, py - t * by);
    if (off < best.off) best = { along: cum[i]! + t * Math.sqrt(len2), off };
  }
  return best;
}

/** The point `along` metres from the start of the route (clamped to its ends). */
export function pointAlong(pts: LatLon[], along: number): LatLon {
  const cum = cumulative(pts);
  if (along <= 0) return pts[0]!;
  for (let i = 0; i + 1 < pts.length; i++) {
    if (along <= cum[i + 1]!) {
      const t = (along - cum[i]!) / Math.max(1, cum[i + 1]! - cum[i]!);
      return { lat: pts[i]!.lat + (pts[i + 1]!.lat - pts[i]!.lat) * t, lon: pts[i]!.lon + (pts[i + 1]!.lon - pts[i]!.lon) * t };
    }
  }
  return pts[pts.length - 1]!;
}

/** Where the schedule says the bus is, as metres along the route, given each stop's scheduled time. */
export function scheduledAlong(cum: number[], times: number[], now: number): number {
  if (now <= times[0]!) return 0;
  for (let i = 0; i + 1 < times.length; i++) {
    if (now <= times[i + 1]!) {
      const span = Math.max(1, times[i + 1]! - times[i]!);
      return cum[i]! + ((now - times[i]!) / span) * (cum[i + 1]! - cum[i]!);
    }
  }
  return cum[cum.length - 1]!;
}

/** Index of the last stop the bus has already passed at `along` metres. */
export function stopBefore(cum: number[], along: number): number {
  let i = 0;
  while (i + 1 < cum.length && cum[i + 1]! <= along + 0.5) i++;
  return i;
}
