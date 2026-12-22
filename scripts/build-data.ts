// Usage: npm run data -- <gtfs-folder> [--name "Source name"] [--url URL] [--licence "..."] [--out public/data]
// Builds public/data/timetable.json (+ build-report.json) from a GTFS folder.
// Real feeds are never committed: public/data/* is git-ignored.
import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildWire, type Files } from './gtfs.ts';

const args = process.argv.slice(2);
const flag = (name: string, def = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? def) : def;
};
const dir = args.find((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--'));
if (!dir) {
  console.error('Usage: npm run data -- <gtfs-folder> [--name N] [--url U] [--licence L] [--out DIR]');
  process.exit(2);
}
const out = flag('out', 'public/data');
const licence = flag('licence', 'none stated');

const files: Files = {};
for (const f of ['agency', 'stops', 'routes', 'trips', 'stop_times', 'calendar', 'calendar_dates', 'frequencies']) {
  const p = join(dir, `${f}.txt`);
  if (existsSync(p)) files[`${f}.txt`] = readFileSync(p, 'utf8');
}

const t0 = Date.now();
const { wire, report } = buildWire(files, {
  sources: [{ name: flag('name', 'GTFS feed'), url: flag('url', 'local file'), licence }],
});
mkdirSync(out, { recursive: true });
const json = JSON.stringify(wire);
// Write to a temp name then rename so a failed build never leaves a half-written file.
const tmp = join(out, 'timetable.json.tmp');
writeFileSync(tmp, json);
renameSync(tmp, join(out, 'timetable.json'));
writeFileSync(join(out, 'build-report.json'), JSON.stringify(report, null, 2));
console.log(
  `built ${report.trips} trips in ${report.patterns} patterns, ${report.stops} stops in ${Date.now() - t0} ms; ` +
    `${(json.length / 1e6).toFixed(2)} MB json, ${(gzipSync(json).length / 1e6).toFixed(2)} MB gzip`,
);
console.log('dropped:', report.dropped);
if (/none stated/i.test(licence)) console.warn('WARNING: licence is "none stated". Do not publish this data until a licence is recorded.');
