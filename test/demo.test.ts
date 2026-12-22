import { describe, expect, it } from 'vitest';
import { buildWire } from '../scripts/gtfs.ts';
import { demoFiles } from '../scripts/demo-feed.ts';
import { decodeTimetable } from '../src/core/wire.ts';
import { planTrip } from '../src/core/raptor.ts';
import { searchStops } from '../src/core/search.ts';
import { at } from './fixture.ts';

const tt = decodeTimetable(buildWire(demoFiles(), { sources: [{ name: 'DEMO', url: '', licence: '' }] }).wire);

describe('demo feed', () => {
  it('builds without dropping any trips', () => {
    const r = buildWire(demoFiles(), { sources: [{ name: 'DEMO', url: '', licence: '' }] }).report;
    expect(r.dropped).toEqual({});
    expect(r.stops).toBe(20);
  });
  it('plans a one-transfer trip Maninagar to Bopal', () => {
    const from = searchStops(tt, 'maninagar')[0]!, to = searchStops(tt, 'bopal')[0]!;
    const r = planTrip(tt, { from, to, departAt: at('2026-12-23', '08:00') });
    expect(r.length).toBeGreaterThan(0);
    expect(r[0]!.transfers).toBe(1);
  });
  it('has a night bus after midnight', () => {
    const from = searchStops(tt, 'kalupur')[0]!, to = searchStops(tt, 'paldi')[0]!;
    const r = planTrip(tt, { from, to, departAt: at('2026-12-24', '00:05') });
    expect(r.length).toBeGreaterThan(0);
  });
});
