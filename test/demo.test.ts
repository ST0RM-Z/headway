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
  it('assigns modes from agency and route type', () => {
    const m = Object.fromEntries(tt.routes.map((r) => [r.short, r.mode]));
    expect(m).toMatchObject({ D1: 'brts', D2: 'bus', M1: 'metro', M2: 'metro' });
  });
  it('limits a trip to the chosen modes', () => {
    const from = searchStops(tt, 'vastrapur')[0]!, to = searchStops(tt, 'maninagar')[0]!;
    const at0 = at('2026-12-23', '09:00');
    const ride = (r: ReturnType<typeof planTrip>) => r.flatMap((i) => i.legs).flatMap((l) => (l.kind === 'ride' ? [l.mode] : []));
    const metro = planTrip(tt, { from, to, departAt: at0, modes: ['metro'] });
    expect(metro.length).toBeGreaterThan(0);
    expect(new Set(ride(metro))).toEqual(new Set(['metro']));
    const noMetro = planTrip(tt, { from, to, departAt: at0, modes: ['bus', 'brts'] });
    expect(ride(noMetro)).not.toContain('metro');
    expect(planTrip(tt, { from, to, departAt: at0, modes: [] }).every((i) => i.legs.every((l) => l.kind === 'walk'))).toBe(true);
  });
  it('has a night bus after midnight', () => {
    const from = searchStops(tt, 'kalupur')[0]!, to = searchStops(tt, 'paldi')[0]!;
    const r = planTrip(tt, { from, to, departAt: at('2026-12-24', '00:05') });
    expect(r.length).toBeGreaterThan(0);
  });
});
