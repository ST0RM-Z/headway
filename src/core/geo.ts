import type { LatLon } from './types.ts';

const M_PER_DEG = 111195;

/** Equirectangular distance in metres; accurate to well under 1% at city scale. */
export function distanceMetres(a: LatLon, b: LatLon): number {
  const dLat = (b.lat - a.lat) * M_PER_DEG;
  const dLon = (b.lon - a.lon) * M_PER_DEG * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

export const WALK_SPEED_MPS = 1.25;
export const DETOUR_FACTOR = 1.3;
/** How far a person is asked to walk to the first stop, from the last stop, or between stops. */
export const WALK_RADIUS_M = 400;

/** Straight-line distance times a detour factor, over walking speed, rounded up to whole seconds. */
export function walkSeconds(metres: number): number {
  return Math.ceil((metres * DETOUR_FACTOR) / WALK_SPEED_MPS);
}
