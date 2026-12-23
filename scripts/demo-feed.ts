// A small made-up GTFS feed for dry runs. Stop names are real Ahmedabad areas, but the
// coordinates are approximate and the lines and times are INVENTED. Never present as real.
import { distanceMetres } from '../src/core/geo.ts';
import type { Files } from './gtfs.ts';

const S: Record<string, [string, number, number]> = {
  VAT: ['Vatva', 22.961, 72.643],
  MAN: ['Maninagar', 22.9967, 72.6008],
  KAN: ['Kankaria', 23.0072, 72.6016],
  KAL: ['Kalupur Station', 23.0268, 72.6012],
  SHA: ['Shahibaug', 23.051, 72.59],
  AIR: ['Airport Circle', 23.077, 72.626],
  NAR: ['Naroda', 23.068, 72.658],
  SAB: ['Sabarmati', 23.077, 72.585],
  CHA: ['Chandkheda', 23.109, 72.587],
  RAN: ['Ranip', 23.085, 72.57],
  GHA: ['Ghatlodia', 23.064, 72.556],
  ITO: ['Income Tax', 23.039, 72.566],
  NAV: ['Navrangpura', 23.0364, 72.5614],
  PAL: ['Paldi', 23.0128, 72.5605],
  GUN: ['Gujarat University', 23.035, 72.547],
  VAS: ['Vastrapur', 23.0378, 72.529],
  THA: ['Thaltej', 23.0495, 72.51],
  SAT: ['Satellite', 23.03, 72.5172],
  ISK: ['ISKCON Cross Road', 23.03, 72.507],
  BOP: ['Bopal', 23.03, 72.466],
  GOT: ['Gota', 23.1, 72.545],
  SOL: ['Sola', 23.0755, 72.5205],
  KHO: ['Khodiyar Nagar', 23.0795, 72.5465],
  VAD: ['Vadaj', 23.0695, 72.5645],
  NRP: ['Naranpura', 23.0545, 72.5565],
  STA: ['Sardar Patel Stadium', 23.0415, 72.5605],
  ASH: ['Ashram Road', 23.0285, 72.5705],
  LAW: ['Law Garden', 23.0255, 72.5575],
  ELL: ['Ellisbridge', 23.0185, 72.5655],
  CTM: ['CTM', 22.9935, 72.6405],
  RAM: ['Ramol', 22.9715, 72.6625],
  GHM: ['Ghodasar', 22.9965, 72.6165],
  ODH: ['Odhav', 23.0235, 72.6665],
  VST: ['Vastral', 23.0, 72.6705],
  SGH: ['SG Highway', 23.0705, 72.5125],
  JDG: ['Jagatpur', 23.1085, 72.5215],
};

type Line = { id: string; long: string; stops: string[]; first: number; last: number; wd: number; we: number; agency: 'AMTS' | 'AJL' | 'GMRC'; mps?: number };
const LINES: Line[] = [
  { id: 'D1', long: 'Maninagar - Chandkheda', stops: ['MAN', 'KAN', 'KAL', 'SHA', 'SAB', 'CHA'], first: 6 * 60, last: 21 * 60 + 40, wd: 15, we: 30 , agency: 'AJL' },
  { id: 'D2', long: 'Kalupur - Bopal', stops: ['KAL', 'ITO', 'NAV', 'GUN', 'VAS', 'SAT', 'ISK', 'BOP'], first: 6 * 60, last: 21 * 60 + 40, wd: 15, we: 30 , agency: 'AMTS' },
  { id: 'D3', long: 'Paldi - Chandkheda', stops: ['PAL', 'NAV', 'GHA', 'RAN', 'CHA'], first: 6 * 60 + 30, last: 21 * 60, wd: 20, we: 40 , agency: 'AMTS' },
  { id: 'D4', long: 'Vatva - Naroda', stops: ['VAT', 'MAN', 'KAN', 'KAL', 'SHA', 'AIR', 'NAR'], first: 6 * 60, last: 21 * 60, wd: 20, we: 40 , agency: 'AJL' },
  { id: 'D5', long: 'Thaltej - Paldi', stops: ['THA', 'VAS', 'GUN', 'PAL'], first: 7 * 60, last: 20 * 60, wd: 20, we: 30 , agency: 'AMTS' },
  { id: 'D6', long: 'Night: Kalupur - Paldi', stops: ['KAL', 'ITO', 'NAV', 'PAL'], first: 22 * 60, last: 24 * 60 + 30, wd: 60, we: 60 , agency: 'AMTS' },
  { id: 'M1', long: 'Metro: Thaltej - Maninagar', stops: ['THA', 'VAS', 'GUN', 'NAV', 'KAL', 'KAN', 'MAN'], first: 6 * 60 + 30, last: 22 * 60, wd: 8, we: 12, agency: 'GMRC', mps: 10 },
  { id: 'M2', long: 'Metro: Chandkheda - Paldi', stops: ['CHA', 'SAB', 'SHA', 'KAL', 'PAL'], first: 6 * 60 + 30, last: 22 * 60, wd: 10, we: 15, agency: 'GMRC', mps: 10 },
  { id: 'D7', long: 'Gota - Paldi', stops: ['GOT', 'CHA', 'GHA', 'NRP', 'STA', 'NAV', 'ELL', 'PAL'], first: 6 * 60, last: 21 * 60 + 30, wd: 12, we: 25, agency: 'AMTS' },
  { id: 'D8', long: 'Sola - Kalupur', stops: ['SOL', 'KHO', 'GHA', 'VAD', 'NRP', 'ASH', 'LAW', 'KAL'], first: 6 * 60 + 15, last: 21 * 60 + 15, wd: 15, we: 30, agency: 'AMTS' },
  { id: 'D9', long: 'Jagatpur - SG Highway - Vastrapur', stops: ['JDG', 'SOL', 'SGH', 'THA', 'VAS'], first: 6 * 60 + 30, last: 21 * 60, wd: 20, we: 40, agency: 'AMTS' },
  { id: 'D10', long: 'Ramol - Maninagar - Odhav', stops: ['RAM', 'CTM', 'GHM', 'MAN', 'VAT'], first: 6 * 60 + 30, last: 21 * 60, wd: 20, we: 40, agency: 'AMTS' },
  { id: 'D11', long: 'Vastral - Odhav - Naroda', stops: ['VST', 'ODH', 'NAR', 'AIR'], first: 7 * 60, last: 20 * 60 + 30, wd: 25, we: 40, agency: 'AMTS' },
];

const hms = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

export function demoFiles(): Files {
  const stops = ['stop_id,stop_name,stop_lat,stop_lon', ...Object.entries(S).map(([id, [n, la, lo]]) => `DEMO_${id},${n},${la},${lo}`)];
  const routes = ['route_id,agency_id,route_short_name,route_long_name,route_type', ...LINES.map((l) => `${l.id},${l.agency},${l.id},${l.long},${l.agency === 'GMRC' ? 1 : 3}`)];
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
    'agency.txt': 'agency_id,agency_name\nAMTS,Demo AMTS\nAJL,Demo Janmarg BRTS\nGMRC,Demo Metro Rail\n',
    'stops.txt': stops.join('\n') + '\n',
    'routes.txt': routes.join('\n') + '\n',
    'trips.txt': trips.join('\n') + '\n',
    'stop_times.txt': times.join('\n') + '\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WD,1,1,1,1,1,0,0,20261201,20271231\nWE,0,0,0,0,0,1,1,20261201,20271231\n',
  };
}
