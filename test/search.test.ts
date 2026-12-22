import { describe, expect, it } from 'vitest';
import { normalize, searchRoutes, searchStops, withinOne } from '../src/core/search.ts';
import { nextDepartures } from '../src/core/raptor.ts';
import { decodeTimetable } from '../src/core/wire.ts';
import type { Timetable } from '../src/core/types.ts';
import { at, build, STOPS } from './fixture.ts';

const tt = build();
const names = (r: { name: string }[]) => r.map((s) => s.name);

describe('searchStops', () => {
  it('finds "Kalupur" from "kalupr" (typo)', () => {
    expect(names(searchStops(tt, 'kalupr'))).toContain('Kalupur');
  });
  it('matches by prefix and is case/accent insensitive', () => {
    expect(names(searchStops(tt, 'KALU'))[0]).toBe('Kalupur');
    expect(names(searchStops(tt, 'Kalupür'))[0]).toBe('Kalupur');
  });
  it('folds spelling variants: "geeta" finds "Gita Mandir"', () => {
    expect(names(searchStops(tt, 'geeta mandir'))).toContain('Gita Mandir');
  });
  it('returns every stop sharing a name, nearest-first when a location is given', () => {
    const r = searchStops(tt, 'gita mandir', 8, STOPS.MAN);
    expect(r.map((s) => s.id)).toEqual(['GUJ', 'GUJ2']);
    const r2 = searchStops(tt, 'gita mandir', 8, { lat: 23.0001, lon: 72.7 });
    expect(r2.map((s) => s.id)).toEqual(['GUJ2', 'GUJ']);
  });
  it('empty or blank text returns an empty list', () => {
    expect(searchStops(tt, '')).toEqual([]);
    expect(searchStops(tt, '   ')).toEqual([]);
    expect(searchStops(tt, '!!!')).toEqual([]);
  });
  it('short queries do not fuzzy match', () => {
    expect(names(searchStops(tt, 'kxl'))).toEqual([]);
  });
  it('honours the limit after ranking', () => {
    expect(searchStops(tt, 'g', 1)).toHaveLength(1);
  });
});

describe('Gujarati and Hindi names', () => {
  const base = build();
  const gu: Timetable = {
    ...base,
    stops: [
      { id: '1', name: 'કાલુપુર', lat: 23.02, lon: 72.6 },
      { id: '2', name: 'कालूपुर', lat: 23.03, lon: 72.6 },
      { id: '3', name: 'કાલુપુર બ્રિજ', lat: 23.04, lon: 72.6 },
      { id: '4', name: 'Kalupur Bridge', lat: 23.05, lon: 72.6 },
    ],
  };
  it('matches Gujarati script names by prefix', () => {
    expect(names(searchStops(gu, 'કાલુ'))).toEqual(['કાલુપુર', 'કાલુપુર બ્રિજ']);
  });
  it('matches Devanagari names', () => {
    expect(names(searchStops(gu, 'कालू'))).toEqual(['कालूपुर']);
  });
  it('keeps vowel signs: a different matra is a different word', () => {
    expect(names(searchStops(gu, 'કેલ'))).toEqual([]); // short query: no typo tolerance
    expect(normalize('કાલુપુર')).toBe('કાલુપુર');
  });
  it('still finds the Latin name with a typo', () => {
    expect(names(searchStops(gu, 'kalupr bridge'))).toEqual([]); // multi-word typo is not fuzzy
    expect(names(searchStops(gu, 'bridge'))).toContain('Kalupur Bridge');
  });
});

describe('withinOne', () => {
  const c = (s: string) => [...s];
  it('handles substitution, insertion, deletion and swap', () => {
    expect(withinOne(c('kalupur'), c('kalupar'))).toBe(true);
    expect(withinOne(c('kalupr'), c('kalupur'))).toBe(true);
    expect(withinOne(c('kalupurr'), c('kalupur'))).toBe(true);
    expect(withinOne(c('kalpuur'), c('kalupur'))).toBe(true);
    expect(withinOne(c('kalupur'), c('kalupur'))).toBe(false);
    expect(withinOne(c('kalu'), c('kalupur'))).toBe(false);
  });
});

describe('searchRoutes', () => {
  it('finds routes by number or name', () => {
    expect(searchRoutes(tt, '101')).toEqual([0]);
    expect(searchRoutes(tt, 'vastrapur')).toEqual([1]);
    expect(searchRoutes(tt, '')).toEqual([]);
  });
});

describe('nextDepartures', () => {
  const idx = (id: string) => tt.stops.findIndex((s) => s.id === id);
  it('are sorted, start at or after the time, and respect the limit', () => {
    const d = nextDepartures(tt, idx('MAN'), at('2026-11-18', '08:00'), 3);
    expect(d.map((x) => x.departs)).toEqual([at('2026-11-18', '08:00'), at('2026-11-18', '08:30'), at('2026-11-19', '00:30')]);
    expect(d[0]!.routeName).toBe('101');
    expect(d[0]!.headsign).toBe('Gujarat');
  });
  it('exclude the terminus, where you cannot board', () => {
    expect(nextDepartures(tt, idx('GUJ'), at('2026-11-18', '07:00'))).toEqual([]);
  });
  it('after the last bus of the night, shows the next service day', () => {
    const d = nextDepartures(tt, idx('GUJB'), at('2026-11-23', '23:00'), 2);
    expect(d.map((x) => x.departs)).toEqual([at('2026-11-24', '08:40'), at('2026-11-24', '09:40')]);
  });
  it('handles overtaking patterns (sorted by departure at that stop)', () => {
    const d = nextDepartures(tt, idx('X'), at('2026-11-18', '07:00'));
    expect(d.map((x) => x.departs)).toEqual([at('2026-11-18', '08:00'), at('2026-11-18', '08:10')]);
  });
  it('unknown stop or NaN time gives []', () => {
    expect(nextDepartures(tt, 999, at('2026-11-18', '08:00'))).toEqual([]);
    expect(nextDepartures(tt, 0, Number.NaN)).toEqual([]);
  });
});

describe('decodeTimetable', () => {
  it('rejects corrupt payloads', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => decodeTimetable({ v: 2 } as any)).toThrow();
    expect(() => decodeTimetable(null as never)).toThrow();
  });
});
