import { describe, expect, it } from 'vitest';
import { decodePlace, encodePlace } from '../src/ui/place.ts';
import type { Timetable } from '../src/core/types.ts';

const tt = { stops: [{ id: 'A', name: 'A', lat: 23, lon: 72.5 }] } as unknown as Timetable;

describe('places', () => {
  it('keeps the name of a found place through a link', () => {
    const p = { kind: 'gps', lat: 23.0755, lon: 72.5205, name: 'Sola Road, Ghatlodia' } as const;
    expect(decodePlace(tt, encodePlace(p))).toEqual(p);
  });
  it('still reads plain coordinates as My location', () => {
    expect(decodePlace(tt, 'g:23.00000,72.50000')).toEqual({ kind: 'gps', lat: 23, lon: 72.5, name: 'My location' });
  });
  it('rejects out-of-range coordinates', () => {
    expect(decodePlace(tt, 'g:123,72')).toBeNull();
  });
});

import { NoNearbyStopsError, planTrip } from '../src/core/index.ts';
import { readFileSync } from 'node:fs';
import { decodeTimetable } from '../src/core/wire.ts';

describe('walk distance', () => {
  const raw = JSON.parse(readFileSync('public/demo/timetable.json', 'utf8'));
  const real = decodeTimetable(raw);
  const s = real.stops[0]!;
  const far = { lat: s.lat + 0.0072, lon: s.lon }; // ~800 m north of a stop
  const t = { from: far, to: { lat: s.lat, lon: s.lon }, departAt: 1_800_000_000 };
  it('refuses a start 800 m from any stop at the default radius, accepts it with a longer walk', () => {
    const near = real.stops.some((x) => Math.hypot((x.lat - far.lat) * 111000, (x.lon - far.lon) * 102000) <= 400);
    if (!near) expect(() => planTrip(real, t)).toThrow(NoNearbyStopsError);
    expect(() => planTrip(real, { ...t, maxWalk: 1500 })).not.toThrow();
  });
});
