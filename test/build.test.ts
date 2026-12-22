import { describe, expect, it } from 'vitest';
import { buildWire, parseCsv, parseTime } from '../scripts/gtfs.ts';
import { decodeTimetable } from '../src/core/wire.ts';
import { dayNumToYmd, dayLabel, formatClock, formatDuration, formatWhen, localParts, parseClock, ymdToDayNum, weekday } from '../src/core/time.ts';
import { at, build as build0, files } from './fixture.ts';

const src = [{ name: 't', url: 't', licence: 't' }];

describe('csv and times', () => {
  it('parses quoted commas, quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x,1","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x,1', 'he said "hi"']]);
  });
  it('parses times past 24:00:00 and blanks', () => {
    expect(parseTime('25:10:00')).toBe(90600);
    expect(parseTime('')).toBeNull();
    expect(() => parseTime('8am')).toThrow();
  });
});

describe('buildWire', () => {
  it('builds patterns grouped by route, headsign and stops, sorted by departure', () => {
    const { wire, report } = buildWire(files, { sources: src });
    expect(report.trips).toBe(8);
    const a = wire.patterns.find((p) => p.r === 0)!;
    expect(a.n).toBe(4);
    expect(a.sv).toEqual([0, 0, 1, 0]); // A1 A2 (WK), A4 09:00 (WE), A3 24:30 (WK): sorted by departure
  });
  it('round trips through decode with times intact (incl. > 24h)', () => {
    const tt = decodeTimetable(JSON.parse(JSON.stringify(buildWire(files, { sources: src }).wire)));
    const p = tt.patterns[0]!;
    expect(Array.from(p.dep.subarray(0, 4))).toEqual([28800, 29400, 30000, 30600]);
    expect(p.arr[3 * 4 + 3]).toBe(90600); // A3 sorts last
    expect(p.fifo).toBe(true);
    expect(tt.patterns.find((x) => tt.routes[x.route]!.id === 'C')!.fifo).toBe(false);
  });
  it('drops trips with an implausible gap and reports them', () => {
    const bad = { ...files, 'stop_times.txt': files['stop_times.txt'] + 'B1,32:55:00,32:55:00,VAS,3,1\nB1,00:00:00,00:00:00,GUJ,4,1\n' };
    const ok = buildWire(files, { sources: src }).report.trips;
    const r = buildWire(
      { ...files, 'stop_times.txt': (files['stop_times.txt'] as string).replace('B1,08:55:00,08:55:00,VAS,2,1', 'B1,35:55:00,35:55:00,VAS,2,1') },
      { sources: src },
    ).report;
    expect(r.trips).toBe(ok - 1);
    expect(r.dropped['implausible-gap']).toBe(1);
    expect(r.droppedTripIds[0]).toContain('B1');
    expect(bad).toBeTruthy();
  });
  it('interpolates blank times by stop position', () => {
    const f = { ...files, 'stop_times.txt': (files['stop_times.txt'] as string).replace('A1,08:10:00,08:10:00,KAL,2,1', 'A1,,,KAL,2,0').replace('A1,08:20:00,08:20:00,LAD,3,1', 'A1,,,LAD,3,0') };
    const tt = decodeTimetable(buildWire(f, { sources: src }).wire);
    const p = tt.patterns[0]!;
    expect(Array.from(p.dep.subarray(0, 4))).toEqual([28800, 29400, 30000, 30600]);
  });
  it('refuses frequencies.txt instead of silently omitting those trips', () => {
    expect(() => buildWire({ ...files, 'frequencies.txt': 'trip_id,start_time,end_time,headway_secs\n' }, { sources: src })).toThrow(/frequencies/);
  });
  it('reports a missing column and missing file clearly', () => {
    expect(() => buildWire({ ...files, 'stops.txt': 'stop_id,stop_name\nA,B\n' }, { sources: src })).toThrow(/stop_lat/);
    expect(() => buildWire({ ...files, 'trips.txt': undefined }, { sources: src })).toThrow(/trips.txt/);
  });
  it('skips trips that name an unknown route, service or stop', () => {
    const f = {
      ...files,
      'trips.txt': (files['trips.txt'] as string) + 'ZZ,WK,T9,Nowhere\nA,NOPE,T8,Nowhere\nA,WK,T7,Nowhere\n',
      'stop_times.txt': (files['stop_times.txt'] as string) + 'T7,09:00:00,09:00:00,MAN,1,1\nT7,09:10:00,09:10:00,NOSTOP,2,1\n',
    };
    const r = buildWire(f, { sources: src }).report;
    expect(r.dropped['unknown-route']).toBe(1);
    expect(r.dropped['unknown-service']).toBe(1);
    expect(r.dropped['unknown-stop']).toBe(1);
  });
});

describe('route modes', () => {
  it('defaults to bus, picks BRTS by agency name and metro by route type', () => {
    const f = {
      ...files,
      'agency.txt': 'agency_id,agency_name\nA1,City Bus\nJ1,Janmarg BRTS\n',
      'routes.txt': 'route_id,agency_id,route_short_name,route_long_name,route_type\nA,A1,101,x,3\nB,J1,202,y,3\nC,A1,303,z,1\n',
    };
    const tt = decodeTimetable(buildWire(f, { sources: src }).wire);
    expect(tt.routes.map((r) => r.mode)).toEqual(['bus', 'brts', 'metro']);
    expect(build0().routes.every((r) => r.mode === 'bus')).toBe(true);
  });
});

describe('time helpers', () => {
  it('uses fixed IST regardless of device time zone', () => {
    // 2026-11-18 18:29:59 UTC is 23:59:59 IST, one second later it is the next local day
    const e = Date.UTC(2026, 10, 18, 18, 29, 59) / 1000;
    const a = localParts(e);
    const b = localParts(e + 1);
    expect(b.dayNum).toBe(a.dayNum + 1);
    expect(a.sec).toBe(86399);
    expect(b.sec).toBe(0);
  });
  it('round trips dates and finds weekdays', () => {
    expect(dayNumToYmd(ymdToDayNum('20261118'))).toBe('2026-11-18');
    expect(weekday(ymdToDayNum('2026-11-18'))).toBe(2); // Wednesday
    expect(() => ymdToDayNum('2026-02-30')).toThrow();
  });
  it('formats clock times including midnight and noon', () => {
    expect(formatClock(0)).toBe('12:00 am');
    expect(formatClock(43200)).toBe('12:00 pm');
    expect(formatClock(90600)).toBe('1:10 am');
    expect(formatClock(5 * 3600 + 10 * 60)).toBe('5:10 am');
  });
  it('labels other days', () => {
    const ref = ymdToDayNum('2026-11-18');
    expect(dayLabel(ref + 1, ref)).toBe('Tomorrow');
    expect(dayLabel(ref + 2, ref)).toBe('Fri 20 Nov');
    expect(formatWhen(at('2026-11-19', '05:10'), ref)).toBe('Tomorrow 5:10 am');
    expect(formatWhen(at('2026-11-18', '17:05'), ref)).toBe('5:05 pm');
  });
  it('formats durations and parses clock text', () => {
    expect(formatDuration(35 * 60)).toBe('35 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3900)).toBe('1 h 5 min');
    expect(parseClock('7:30 am')).toBe(27000);
    expect(parseClock('19:05')).toBe(68700);
    expect(parseClock('12:15 am')).toBe(900);
    expect(parseClock('25:00')).toBeNull();
    expect(parseClock('nope')).toBeNull();
  });
});
