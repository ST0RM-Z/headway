const RAD = Math.PI / 180;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Height of the sun above the horizon, in degrees, at an instant and place. Works offline: pure maths. */
export function sunAltitude(epochMs: number, lat: number, lon: number): number {
  const n = epochMs / 86400000 + 2440587.5 - 2451545.0; // days since J2000
  const L = mod(280.46 + 0.9856474 * n, 360);
  const g = mod(357.528 + 0.9856003 * n, 360) * RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const eps = (23.439 - 0.0000004 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = mod(280.46061837 + 360.98564736629 * n, 360);
  const ha = (gmst + lon) * RAD - ra;
  const sinAlt = Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(ha);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) / RAD;
}

/** True from just before sunrise until just after sunset, so the map goes dark once the light has really gone. */
export function isDaylight(epochMs: number, lat: number, lon: number): boolean {
  return sunAltitude(epochMs, lat, lon) > -1;
}
