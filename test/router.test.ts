import { describe, expect, it } from 'vitest';
import { NoNearbyStopsError, planTrip } from '../src/core/raptor.ts';
import { DETOUR_FACTOR, WALK_SPEED_MPS, distanceMetres } from '../src/core/geo.ts';
import { formatClock, localParts } from '../src/core/time.ts';
import { STOPS, at, build } from './fixture.ts';

const tt = build();
// 2026-11-18 is a Wednesday; 2026-11-19 (Thu) is a holiday running the weekend timetable.
const clockOf = (epoch: number) => formatClock(localParts(epoch).sec);

describe('planTrip', () => {
  it('direct trip returns one ride leg with correct times', () => {
    const r = planTrip(tt, { from: STOPS.KAL, to: STOPS.LAD, departAt: at('2026-11-18', '07:50') });
    expect(r).toHaveLength(1);
    const it = r[0]!;
    expect(it.transfers).toBe(0);
    const rides = it.legs.filter((l) => l.kind === 'ride');
    expect(rides).toHaveLength(1);
    expect(clockOf(it.departs)).toBe('8:10 am');
    expect(clockOf(it.arrives)).toBe('8:20 am');
    const ride = rides[0]!;
    if (ride.kind !== 'ride') throw new Error();
    expect(ride.routeName).toBe('101');
    expect(ride.stops).toHaveLength(2);
  });

  it('one-transfer trip walks between stops and rides the second route', () => {
    const r = planTrip(tt, { from: STOPS.MAN, to: STOPS.VAS, departAt: at('2026-11-18', '07:50') });
    expect(r).toHaveLength(1);
    const it = r[0]!;
    expect(it.transfers).toBe(1);
    expect(it.legs.map((l) => l.kind)).toEqual(['ride', 'walk', 'ride']);
    expect(clockOf(it.arrives)).toBe('8:55 am');
    // 170 m or so between the two Gujarat stops
    const walk = it.legs[1]!;
    if (walk.kind !== 'walk') throw new Error();
    expect(walk.seconds).toBeGreaterThan(150);
    expect(walk.seconds).toBeLessThan(260);
  });

  it('respects maxTransfers', () => {
    const r = planTrip(tt, { from: STOPS.MAN, to: STOPS.VAS, departAt: at('2026-11-18', '07:50'), maxTransfers: 0 });
    expect(r).toEqual([]);
  });

  it('walk leg seconds equal straight-line metres times detour factor over walking speed (rounded up)', () => {
    const from = { lat: 23.0, lon: 72.6012 }; // ~123 m east of MAN
    const r = planTrip(tt, { from, to: STOPS.LAD, departAt: at('2026-11-18', '07:50') });
    const walk = r[0]!.legs[0]!;
    if (walk.kind !== 'walk') throw new Error();
    const metres = distanceMetres(from, STOPS.MAN);
    expect(walk.seconds).toBe(Math.ceil((metres * DETOUR_FACTOR) / WALK_SPEED_MPS));
    // the ride is still caught: departure is after the walk
    expect(r[0]!.departs).toBe(at('2026-11-18', '08:00') - walk.seconds);
  });

  it('NoNearbyStopsError when origin is 5 km from any stop', () => {
    expect(() => planTrip(tt, { from: { lat: 23.2, lon: 72.8 }, to: STOPS.LAD, departAt: at('2026-11-18', '08:00') })).toThrow(NoNearbyStopsError);
    try {
      planTrip(tt, { from: { lat: 23.2, lon: 72.8 }, to: STOPS.LAD, departAt: at('2026-11-18', '08:00') });
    } catch (e) {
      expect((e as NoNearbyStopsError).side).toBe('from');
    }
  });

  it('NoNearbyStopsError names the destination side', () => {
    try {
      planTrip(tt, { from: STOPS.MAN, to: { lat: 23.2, lon: 72.8 }, departAt: at('2026-11-18', '08:00') });
      throw new Error('should throw');
    } catch (e) {
      expect(e).toBeInstanceOf(NoNearbyStopsError);
      expect((e as NoNearbyStopsError).side).toBe('to');
    }
  });

  it('after-midnight trip found for a 00:10 departure (belongs to the previous service day)', () => {
    // A3 runs Wed 24:30 = Thu 00:30
    const r = planTrip(tt, { from: STOPS.MAN, to: STOPS.GUJ, departAt: at('2026-11-19', '00:10') });
    expect(r).toHaveLength(1);
    expect(clockOf(r[0]!.departs)).toBe('12:30 am');
    expect(clockOf(r[0]!.arrives)).toBe('1:10 am');
  });

  it('holiday exceptions pick the weekend timetable on a weekday', () => {
    const r = planTrip(tt, { from: STOPS.KAL, to: STOPS.LAD, departAt: at('2026-11-19', '07:50') });
    expect(r).toHaveLength(1);
    expect(clockOf(r[0]!.departs)).toBe('9:10 am'); // A4, the weekend trip
  });

  it('a late-evening query finds the next morning when nothing else is left', () => {
    // Monday 23:00; route B stops at night and runs again Tuesday 08:40
    const r = planTrip(tt, { from: STOPS.GUJB, to: STOPS.VAS, departAt: at('2026-11-23', '23:00') });
    expect(r).toHaveLength(1);
    expect(r[0]!.arrives).toBe(at('2026-11-24', '08:55'));
  });

  it('chooses the faster trip when a later one overtakes (non-FIFO pattern)', () => {
    const r = planTrip(tt, { from: STOPS.X, to: STOPS.Y, departAt: at('2026-11-18', '07:55') });
    expect(r).toHaveLength(1);
    expect(clockOf(r[0]!.arrives)).toBe('8:30 am');
  });

  it('returns [] outside the schedule range and when nothing runs', () => {
    expect(planTrip(tt, { from: STOPS.KAL, to: STOPS.LAD, departAt: at('2030-01-01', '08:00') })).toEqual([]);
    // Sunday: route B does not run, so the first option is Monday morning
    const sun = planTrip(tt, { from: STOPS.GUJB, to: STOPS.VAS, departAt: at('2026-11-22', '09:00') });
    expect(sun[0]!.arrives).toBe(at('2026-11-23', '08:55'));
  });

  it('offers a walk when origin and destination are close', () => {
    const r = planTrip(tt, { from: STOPS.GUJ, to: STOPS.GUJB, departAt: at('2026-11-18', '12:00') });
    expect(r[0]!.legs).toHaveLength(1);
    expect(r[0]!.legs[0]!.kind).toBe('walk');
  });

  it('rejects a non-finite departure time', () => {
    expect(() => planTrip(tt, { from: STOPS.KAL, to: STOPS.LAD, departAt: Number.NaN })).toThrow(RangeError);
  });

  it('legs chain: each leg starts where the previous one ended', () => {
    const r = planTrip(tt, { from: STOPS.MAN, to: STOPS.VAS, departAt: at('2026-11-18', '07:50') })[0]!;
    for (let i = 1; i < r.legs.length; i++) {
      const a = r.legs[i - 1]!;
      const b = r.legs[i]!;
      const endStop = a.kind === 'ride' ? a.toStop : a.toStop;
      const startStop = b.kind === 'ride' ? b.fromStop : b.fromStop;
      if (endStop !== undefined && startStop !== undefined) {
        const pa = tt.stops[endStop]!;
        const pb = tt.stops[startStop]!;
        expect(distanceMetres(pa, pb)).toBeLessThan(400);
      }
    }
    expect(r.arrives).toBeGreaterThan(r.departs);
  });
});
