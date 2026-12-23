import { describe, expect, it } from 'vitest';
import { isDaylight, sunAltitude } from '../src/core/sun.ts';

const AMD = { lat: 23.0225, lon: 72.5714 };
const ist = (iso: string) => Date.parse(`${iso}+05:30`);

describe('daylight in Ahmedabad', () => {
  it.each([
    ['2026-12-23T12:30', true],
    ['2026-12-23T08:30', true],
    ['2026-12-23T17:00', true],
    ['2026-12-23T19:30', false],
    ['2026-12-23T23:00', false],
    ['2026-12-23T05:30', false],
    ['2026-06-21T06:30', true], // summer sunrise is earlier
    ['2026-06-21T19:30', false],
  ])('%s -> day=%s', (t, day) => {
    expect(isDaylight(ist(t), AMD.lat, AMD.lon)).toBe(day);
  });
  it('sun is high at noon and below the horizon at midnight', () => {
    expect(sunAltitude(ist('2026-12-23T12:30'), AMD.lat, AMD.lon)).toBeGreaterThan(40);
    expect(sunAltitude(ist('2026-12-23T00:30'), AMD.lat, AMD.lon)).toBeLessThan(-30);
  });
});
