import { SERVICES } from '../config.ts';
import type { LatLon } from '../core/types.ts';

export type Sky = 'clear' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'storm' | 'snow';
export type Weather = { sky: Sky; tempC: number; windKmh: number; fetchedAt: number };

export const SKY_LABEL: Record<Sky, string> = { clear: 'Clear', cloudy: 'Cloudy', fog: 'Fog', drizzle: 'Drizzle', rain: 'Rain', storm: 'Thunderstorm', snow: 'Snow' };

/** WMO weather codes, as Open-Meteo reports them. */
export function skyFromCode(code: number): Sky {
  if (code >= 95) return 'storm';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code === 2 || code === 3) return 'cloudy';
  return 'clear';
}

const KEY = 'headway.weather';
const FRESH_MS = 20 * 60 * 1000;

type Cached = Weather & { lat: number; lon: number };
const r2 = (n: number): number => Math.round(n * 100) / 100;

function readCache(at: LatLon): Weather | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? '') as Cached;
    if (Date.now() - c.fetchedAt < FRESH_MS && Math.abs(c.lat - r2(at.lat)) < 0.1 && Math.abs(c.lon - r2(at.lon)) < 0.1) return c;
  } catch { /* nothing cached */ }
  return null;
}

/** Current weather at a place. Null when offline or the service is down: the map simply has no animation. */
export async function fetchWeather(at: LatLon): Promise<Weather | null> {
  const cached = readCache(at);
  if (cached) return cached;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  try {
    const url = `${SERVICES.weather.url}/v1/forecast?latitude=${r2(at.lat)}&longitude=${r2(at.lon)}&current=temperature_2m,weather_code,wind_speed_10m&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const j = (await res.json()) as { current?: { temperature_2m?: number; weather_code?: number; wind_speed_10m?: number } };
    const c = j.current;
    if (!c || typeof c.weather_code !== 'number' || typeof c.temperature_2m !== 'number') return null;
    const w: Weather = { sky: skyFromCode(c.weather_code), tempC: Math.round(c.temperature_2m), windKmh: Math.round(c.wind_speed_10m ?? 0), fetchedAt: Date.now() };
    try { localStorage.setItem(KEY, JSON.stringify({ ...w, lat: r2(at.lat), lon: r2(at.lon) })); } catch { /* storage full: fine */ }
    return w;
  } catch {
    return null;
  }
}
