import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildWire, type Files } from '../scripts/gtfs.ts';

const src = [{ name: 't', url: 't', licence: 't' }];
const feed = (times: string, extra: Files = {}): Files => ({
  'stops.txt': 'stop_id,stop_name,stop_lat,stop_lon\na,A,23.0,72.5\nb,B,23.01,72.5\n',
  'routes.txt': 'route_id\nr\n',
  'trips.txt': 'route_id,service_id,trip_id\nr,x,t\n',
  'stop_times.txt': `trip_id,arrival_time,departure_time,stop_id,stop_sequence\n${times}`,
  'calendar.txt': 'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nx,1,1,1,1,1,1,1,20261201,20261231\n',
  ...extra,
});
const good = 't,10:00:00,10:00:00,a,1\nt,10:10:00,10:10:00,b,2\n';
const backwards = 't,10:00:00,10:00:00,a,1\nt,09:00:00,09:00:00,b,2\n';

describe('silent time fixes are reported', () => {
  it('counts nothing on a clean trip', () => {
    expect(buildWire(feed(good), { sources: src }).report.adjusted).toEqual({});
  });
  it('counts a trip whose times go backwards', () => {
    const r = buildWire(feed(backwards), { sources: src }).report;
    expect(r.adjusted).toEqual({ 'time-went-backwards': 1 });
    expect(r.adjustedTripIds).toEqual(['t (time-went-backwards)']);
  });
  it('counts a departure earlier than its arrival', () => {
    const r = buildWire(feed('t,10:00:00,10:00:00,a,1\nt,10:10:00,10:05:00,b,2\n'), { sources: src }).report;
    expect(r.adjusted).toEqual({ 'left-before-arriving': 1 });
  });
});

describe('service window', () => {
  const dates = 'service_id,date,exception_type\nx,20261205,1\nx,20261220,1\n';
  it('comes from the listed dates when a feed only has calendar_dates', () => {
    const f = feed(good, { 'calendar.txt': undefined, 'calendar_dates.txt': dates });
    const { wire } = buildWire(f, { sources: src });
    expect([wire.serviceStart, wire.serviceEnd]).toEqual(['2026-12-05', '2026-12-20']);
  });
  it('stretches to cover a date added outside the weekly range', () => {
    const { wire } = buildWire(feed(good, { 'calendar_dates.txt': 'service_id,date,exception_type\nx,20270105,1\n' }), { sources: src });
    expect([wire.serviceStart, wire.serviceEnd]).toEqual(['2026-12-01', '2027-01-05']);
  });
  it('refuses a feed with no service dates at all', () => {
    const f = feed(good, { 'calendar.txt': undefined, 'calendar_dates.txt': 'service_id,date,exception_type\nx,20261205,2\n' });
    expect(() => buildWire(f, { sources: src })).toThrow(/no service dates/);
  });
});

describe('npm run data runs the validator', () => {
  const run = (times: string, ...flags: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'gtfs-'));
    for (const [name, text] of Object.entries(feed(times))) writeFileSync(join(dir, name), text!);
    const out = join(dir, 'out');
    const res = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/build-data.ts', dir, '--licence', 'test', '--out', out, ...flags], { encoding: 'utf8' });
    return { ...res, out };
  };
  it('warns, records the findings and still builds', () => {
    const r = run(backwards);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/validation: 1 error/);
    const report = JSON.parse(readFileSync(join(r.out, 'build-report.json'), 'utf8'));
    expect(report.validation.errors).toBe(1);
    expect(report.adjusted['time-went-backwards']).toBe(1);
  });
  it('stops without writing a timetable under --strict', () => {
    const r = run(backwards, '--strict');
    expect(r.status).toBe(1);
    expect(existsSync(join(r.out, 'timetable.json'))).toBe(false);
  });
  it('passes --strict on a clean feed', () => {
    expect(run(good, '--strict').status).toBe(0);
  });
});
