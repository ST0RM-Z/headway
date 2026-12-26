import { describe, expect, it } from 'vitest';
import { areaOf, gapsCsv, groupMisses, tidy } from '../src/core/gaps.ts';

const m = (q: string, n = 1) => ({ q, n, visits: n });

describe('missing places report', () => {
  it('drops house numbers', () => {
    expect(tidy('B-204 shivalik residency')).toBe('shivalik residency');
    expect(tidy('flat no 7, shivalik residency')).toBe('shivalik residency');
    expect(tidy('132 feet ring road')).toBe('feet ring road');
  });
  it('folds half-typed words and spelling variants into one row', () => {
    const g = groupMisses([m('shiva', 2), m('shivalik resid'), m('shivalik residency', 3), m('shivalik residancy')]);
    expect(g).toHaveLength(1);
    expect(g[0]!.n).toBe(7);
    expect(g[0]!.home).toBe(true);
  });
  it('keeps different places apart', () => {
    expect(groupMisses([m('satyam flats'), m('shyam flats')])).toHaveLength(2);
    expect(groupMisses([m('gota'), m('gota vasant nagar')])).toHaveLength(2);
  });
  it('reads the area from the words', () => {
    expect(areaOf('sun residency south bopal')).toBe('South Bopal');
    expect(areaOf('sun residency')).toBeNull();
  });
  it('exports CSV that a spreadsheet will not execute', () => {
    expect(gapsCsv(groupMisses([m('=cmd()')]))).toContain(`"'=cmd()"`);
  });
});
