// Usage: npm run data -- <gtfs-folder> [--name "Source name"] [--url URL] [--licence "..."] [--out public/data] [--strict]
// The feed is validated first. Findings are reported; with --strict, validation errors stop the build.
// Builds public/data/timetable.json (+ build-report.json) from a GTFS folder.
// Real feeds are never committed: public/data/* is git-ignored.
import { mkdirSync, readFileSync, existsSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildWire, type Files } from './gtfs.ts';
import { validateFeed } from './validate-gtfs.ts';

const args = process.argv.slice(2);
const flag = (name: string, def = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? (args[i + 1] ?? def) : def;
};
const dir = args.find((a, i) => !a.startsWith('--') && (args[i - 1] === '--strict' || !(args[i - 1] ?? '').startsWith('--')));
if (!dir) {
  console.error('Usage: npm run data -- <gtfs-folder> [--name N] [--url U] [--licence L] [--out DIR] [--strict]');
  process.exit(2);
}
const out = flag('out', 'public/data');
const licence = flag('licence', 'none stated');

const files: Files = {};
for (const f of ['agency', 'stops', 'routes', 'trips', 'stop_times', 'calendar', 'calendar_dates', 'frequencies']) {
  const p = join(dir, `${f}.txt`);
  if (existsSync(p)) files[`${f}.txt`] = readFileSync(p, 'utf8');
}

const findings = validateFeed(files);
const errors = findings.filter((f) => f.level === 'error');
const warnings = findings.length - errors.length;
if (findings.length) {
  console.warn(`validation: ${errors.length} error(s), ${warnings} warning(s). Details: npm run validate:gtfs -- ${dir}`);
  for (const f of errors.slice(0, 10)) console.warn(`  ${f.message}`);
}
if (errors.length && args.includes('--strict')) {
  console.error('Stopped: --strict does not build a feed with validation errors.');
  process.exit(1);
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
writeFileSync(join(out, 'build-report.json'), JSON.stringify({ ...report, validation: { errors: errors.length, warnings, firstErrors: errors.slice(0, 20).map((f) => f.message) } }, null, 2));
console.log(
  `built ${report.trips} trips in ${report.patterns} patterns, ${report.stops} stops in ${Date.now() - t0} ms; ` +
    `${(json.length / 1e6).toFixed(2)} MB json, ${(gzipSync(json).length / 1e6).toFixed(2)} MB gzip`,
);
console.log('dropped:', report.dropped);
console.log('adjusted:', report.adjusted);
if (/none stated/i.test(licence)) console.warn('WARNING: licence is "none stated". Do not publish this data until a licence is recorded.');
