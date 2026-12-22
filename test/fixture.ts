import { buildWire, type Files } from '../scripts/gtfs.ts';
import { decodeTimetable } from '../src/core/wire.ts';
import { midnightEpoch, parseClock, ymdToDayNum } from '../src/core/time.ts';
import type { Timetable } from '../src/core/types.ts';

// Hand-made feed. Stops sit on a roughly north-south line near Ahmedabad.
//   MAN, KAL, LAD, GUJ  -- route A (trips A1 08:00, A2 08:30, A3 24:30 after midnight, A4 weekend 09:00)
//   GUJB (170 m from GUJ; every other pair of stops is 2 km or more apart), VAS -- route B (B1 08:40, B2 09:40), weekdays only
//   X, Y -- route C where the later trip C2 overtakes C1
//   FAR is 5 km from everything.
export const STOPS = {
  MAN: { lat: 23.0, lon: 72.6 },
  KAL: { lat: 23.02, lon: 72.6 },
  LAD: { lat: 23.04, lon: 72.6 },
  GUJ: { lat: 23.06, lon: 72.6 },
  GUJB: { lat: 23.0615, lon: 72.6 },
  VAS: { lat: 23.08, lon: 72.62 },
  X: { lat: 23.1, lon: 72.5 },
  Y: { lat: 23.12, lon: 72.5 },
  FAR: { lat: 23.3, lon: 72.9 },
};

const stopsTxt =
  'stop_id,stop_name,stop_lat,stop_lon\n' +
  Object.entries(STOPS)
    .map(([id, p]) => `${id},${id === 'KAL' ? 'Kalupur' : id === 'GUJ' ? 'Gita Mandir' : id},${p.lat},${p.lon}`)
    .join('\n') +
  '\nGUJ2,Gita Mandir,23.0001,72.7\nGUJ3,Gujarat University,23.0602,72.6\n';

function st(trip: string, stops: string[], times: string[]): string {
  return stops.map((s, i) => `${trip},${times[i]},${times[i]},${s},${i + 1},1`).join('\n');
}

export const files: Files = {
  'stops.txt': stopsTxt,
  'routes.txt': 'route_id,route_short_name,route_long_name\nA,101,Maninagar - Gujarat\nB,202,"Gujarat, Vastrapur"\nC,303,X to Y\n',
  'calendar.txt':
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
    'WK,1,1,1,1,1,0,0,20261101,20271031\nWE,0,0,0,0,0,1,1,20261101,20271031\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nWK,20261119,2\nWE,20261119,1\n',
  'trips.txt':
    'route_id,service_id,trip_id,trip_headsign\n' +
    'A,WK,A1,Gujarat\nA,WK,A2,Gujarat\nA,WK,A3,Gujarat\nA,WE,A4,Gujarat\nB,WK,B1,Vastrapur\nB,WK,B2,Vastrapur\nC,WK,C1,Y\nC,WK,C2,Y\n',
  'stop_times.txt':
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,timepoint\n' +
    [
      st('A1', ['MAN', 'KAL', 'LAD', 'GUJ'], ['08:00:00', '08:10:00', '08:20:00', '08:30:00']),
      st('A2', ['MAN', 'KAL', 'LAD', 'GUJ'], ['08:30:00', '08:40:00', '08:50:00', '09:00:00']),
      st('A3', ['MAN', 'KAL', 'LAD', 'GUJ'], ['24:30:00', '24:40:00', '24:50:00', '25:10:00']),
      st('A4', ['MAN', 'KAL', 'LAD', 'GUJ'], ['09:00:00', '09:10:00', '09:20:00', '09:30:00']),
      st('B1', ['GUJB', 'VAS'], ['08:40:00', '08:55:00']),
      st('B2', ['GUJB', 'VAS'], ['09:40:00', '09:55:00']),
      st('C1', ['X', 'Y'], ['08:00:00', '09:00:00']),
      st('C2', ['X', 'Y'], ['08:10:00', '08:30:00']),
    ].join('\n') +
    '\n',
};

export function build(f: Files = files): Timetable {
  const { wire } = buildWire(f, { sources: [{ name: 'fixture', url: 'test', licence: 'test fixture' }], builtAt: '2026-11-01T00:00:00Z' });
  return decodeTimetable(wire);
}

/** Epoch seconds for a local Ahmedabad date and time. */
export function at(date: string, clock: string): number {
  return midnightEpoch(ymdToDayNum(date)) + (parseClock(clock) as number);
}
