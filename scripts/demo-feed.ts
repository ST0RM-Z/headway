// A small made-up GTFS feed for dry runs, from cities/<city>/demo.ts. Never present as real.
import { loadCity } from '../cities/index.ts';
import { distanceMetres } from '../src/core/geo.ts';
import type { Files } from './gtfs.ts';

const hms = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

export function demoFiles(id = process.env.CITY): Files {
  const { stops: S, lines: LINES, agencies, metroAgencies } = loadCity(id).demo;
  const stops = ['stop_id,stop_name,stop_lat,stop_lon', ...Object.entries(S).map(([id, [n, la, lo]]) => `DEMO_${id},${n},${la},${lo}`)];
  const routes = ['route_id,agency_id,route_short_name,route_long_name,route_type', ...LINES.map((l) => `${l.id},${l.agency},${l.id},${l.long},${metroAgencies.includes(l.agency) ? 1 : 3}`)];
  const trips = ['route_id,service_id,trip_id,trip_headsign'];
  const times = ['trip_id,arrival_time,departure_time,stop_id,stop_sequence,timepoint'];
  const dwell = 30;
  for (const l of LINES) {
    for (const dir of [0, 1]) {
      const seq = dir === 0 ? l.stops : [...l.stops].reverse();
      const head = S[seq[seq.length - 1]!]![0];
      // ride seconds between stops at ~20 km/h
      const legs = seq.slice(1).map((id, i) => {
        const a = S[seq[i]!]!, b = S[id]!;
        return Math.max(120, Math.round(distanceMetres({ lat: a[1], lon: a[2] }, { lat: b[1], lon: b[2] }) / (l.mps ?? 5.5)));
      });
      for (const [svc, step] of [['WD', l.wd], ['WE', l.we]] as const) {
        for (let m = l.first, n = 0; m <= l.last; m += step, n++) {
          const id = `${l.id}${dir}${svc}${n}`;
          trips.push(`${l.id},${svc},${id},${head}`);
          let t = m * 60;
          seq.forEach((s, i) => {
            if (i > 0) t += legs[i - 1]!;
            times.push(`${id},${hms(t)},${hms(t + dwell)},DEMO_${s},${i + 1},1`);
            t += dwell;
          });
        }
      }
    }
  }
  return {
    'agency.txt': ['agency_id,agency_name', ...Object.entries(agencies).map(([id, name]) => `${id},${name}`)].join('\n') + '\n',
    'stops.txt': stops.join('\n') + '\n',
    'routes.txt': routes.join('\n') + '\n',
    'trips.txt': trips.join('\n') + '\n',
    'stop_times.txt': times.join('\n') + '\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WD,1,1,1,1,1,0,0,20261201,20271231\nWE,0,0,0,0,0,1,1,20261201,20271231\n',
  };
}
