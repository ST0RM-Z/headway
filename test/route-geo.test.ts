import { describe, expect, it } from 'vitest';
import { cumulative, pointAlong, scheduledAlong, snapToRoute, stopBefore } from '../src/core/index.ts';

// An east-west line of three points, about 1 km apart.
const lon = (m: number): number => 72.5 + m / 102_000;
const line = [{ lat: 23, lon: lon(0) }, { lat: 23, lon: lon(1000) }, { lat: 23, lon: lon(2000) }];

describe('route geometry', () => {
  it('measures the line', () => { expect(cumulative(line).map(Math.round)).toEqual([0, 1000, 2000]); });
  it('snaps a position on the line to its distance along', () => {
    const s = snapToRoute(line, { lat: 23, lon: lon(1500) });
    expect(Math.round(s.along)).toBe(1500); expect(Math.round(s.off)).toBe(0);
  });
  it('reports how far off the line a position is, and still snaps to the nearest part', () => {
    const s = snapToRoute(line, { lat: 23 + 100 / 111_000, lon: lon(400) });
    expect(Math.round(s.along)).toBe(400); expect(Math.round(s.off)).toBe(100);
  });
  it('clamps positions beyond the ends', () => {
    expect(Math.round(snapToRoute(line, { lat: 23, lon: lon(-500) }).along)).toBe(0);
    expect(Math.round(snapToRoute(line, { lat: 23, lon: lon(3000) }).along)).toBe(2000);
  });
  it('turns a distance back into a point', () => {
    const p = pointAlong(line, 1500);
    expect(Math.round((p.lon - lon(0)) * 102_000)).toBe(1500);
    expect(pointAlong(line, 9999)).toEqual(line[2]);
  });
  it('places the bus by the schedule', () => {
    const cum = cumulative(line);
    expect(Math.round(scheduledAlong(cum, [0, 100, 300], 50))).toBe(500);
    expect(Math.round(scheduledAlong(cum, [0, 100, 300], 200))).toBe(1500);
    expect(scheduledAlong(cum, [0, 100, 300], -5)).toBe(0);
    expect(Math.round(scheduledAlong(cum, [0, 100, 300], 999))).toBe(2000);
  });
  it('finds the stop just passed', () => {
    const cum = cumulative(line);
    expect(stopBefore(cum, 500)).toBe(0); expect(stopBefore(cum, 1000)).toBe(1); expect(stopBefore(cum, 1999)).toBe(1);
  });
});
