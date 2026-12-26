import { describe, expect, it } from 'vitest';
import { CITIES, loadCity } from '../cities/index.ts';

describe.each(Object.entries(CITIES))('city %s', (id, { city, demo }) => {
  const inside = (lat: number, lon: number) => lat >= city.bounds.s && lat <= city.bounds.n && lon >= city.bounds.w && lon <= city.bounds.e;
  it('is registered under its own id', () => expect(city.id).toBe(id));
  it('has its centre and demo stops inside its bounds', () => {
    expect(inside(city.centre.lat, city.centre.lon)).toBe(true);
    for (const [name, lat, lon] of Object.values(demo.stops)) expect(inside(lat, lon), name).toBe(true);
  });
  it('only uses demo stops and agencies it defines', () => {
    for (const l of demo.lines) {
      expect(demo.agencies[l.agency], l.id).toBeDefined();
      for (const s of l.stops) expect(demo.stops[s], `${l.id} ${s}`).toBeDefined();
    }
  });
});

describe('loadCity', () => {
  it('defaults to Ahmedabad and refuses unknown cities', () => {
    expect(loadCity().city.id).toBe('ahmedabad');
    expect(() => loadCity('atlantis')).toThrow(/Unknown CITY/);
  });
});
