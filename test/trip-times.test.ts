import { describe, expect, it } from 'vitest';
import { buildWire } from '../scripts/gtfs.ts';
import { demoFiles } from '../scripts/demo-feed.ts';
import { nextDepartures, tripStopTimes } from '../src/core/index.ts';
import { decodeTimetable } from '../src/core/wire.ts';
import { at } from './fixture.ts';

const tt = decodeTimetable(buildWire(demoFiles(), { sources: [{ name: 'DEMO', url: '', licence: '' }] }).wire);
const now = at('2026-12-23', '08:00');

describe('tripStopTimes', () => {
  it('gives increasing times that start at the departure', () => {
    let checked = 0;
    for (let s = 0; s < tt.stops.length && checked < 5; s++) {
      const d = nextDepartures(tt, s, now, 3)[0];
      if (!d) continue;
      const sp = tt.stopPatterns[s]!;
      let pos = -1;
      for (let i = 0; i < sp.length; i += 2) if (sp[i] === d.pattern) { pos = sp[i + 1]!; break; }
      const times = tripStopTimes(tt, d.pattern, pos, d.departs, now);
      expect(times).not.toBeNull();
      expect(times![pos]).toBe(d.departs);
      for (let i = 1; i < times!.length; i++) expect(times![i]!).toBeGreaterThanOrEqual(times![i - 1]!);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });
  it('returns null for a time no trip has', () => {
    expect(tripStopTimes(tt, 0, 0, 12345, now)).toBeNull();
  });
});
