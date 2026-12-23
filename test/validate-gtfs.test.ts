import { describe, expect, it } from 'vitest';
import { demoFiles } from '../scripts/demo-feed.ts';
import { validateFeed } from '../scripts/validate-gtfs.ts';

const errors = (f: ReturnType<typeof validateFeed>): string[] => f.filter((x) => x.level === 'error').map((x) => x.message);

describe('GTFS validator', () => {
  it('passes the demo feed', () => { expect(errors(validateFeed(demoFiles()))).toEqual([]); });
  it('catches a trip that uses a stop that does not exist', () => {
    const f = demoFiles(); f['stop_times.txt'] = f['stop_times.txt']!.replace(/\n(\w+,[^,]*,[^,]*),[A-Z0-9_]+,/, '\n$1,NOPE,');
    expect(errors(validateFeed(f)).join()).toContain("unknown stop 'NOPE'");
  });
  it('catches times that go backwards', () => {
    const f = demoFiles();
    const lines = f['stop_times.txt']!.split('\n'); const [h0, ...rest] = lines; const cols = h0!.split(',');
    const a = cols.indexOf('arrival_time'), d = cols.indexOf('departure_time');
    const r = rest[1]!.split(','); r[a] = '03:00:00'; r[d] = '03:00:00'; rest[1] = r.join(',');
    f['stop_times.txt'] = [h0, ...rest].join('\n');
    expect(errors(validateFeed(f)).join()).toMatch(/backwards|before it arrives/);
  });
  it('catches a missing file', () => {
    const f = demoFiles(); delete f['trips.txt'];
    expect(errors(validateFeed(f))).toContain('trips.txt is missing');
  });
  it('warns about a stop outside the city', () => {
    const f = demoFiles(); f['stops.txt'] = f['stops.txt']!.trimEnd() + '\nFAR,Far away,12.9,77.5\n';
    expect(validateFeed(f).some((x) => x.level === 'warning' && x.message.includes('FAR'))).toBe(true);
  });
});
