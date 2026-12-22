// Usage: npm run demo   -> writes public/demo/timetable.json (committed; invented data only).
import { mkdirSync, writeFileSync } from 'node:fs';
import { buildWire } from './gtfs.ts';
import { demoFiles } from './demo-feed.ts';

const { wire, report } = buildWire(demoFiles(), {
  sources: [{ name: 'DEMO: made-up routes and times, not real', url: '', licence: 'Synthetic data, free to use' }],
  builtAt: new Date().toISOString(),
});
mkdirSync('public/demo', { recursive: true });
writeFileSync('public/demo/timetable.json', JSON.stringify(wire));
console.log(`demo timetable: ${report.trips} trips, ${report.patterns} patterns, ${report.stops} stops`);
