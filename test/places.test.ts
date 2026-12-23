import { afterEach, describe, expect, it, vi } from 'vitest';

const rows = [
  ['Sun South Rayz', '', 23.0123, 72.4711, 'South Bopal'],
  ['South Bopal', '', 23.0235, 72.4705, ''],
  ['Navrangpura', 'નવરંગપુરા', 23.0366, 72.5602, ''],
];

describe('built-in places', () => {
  afterEach(() => { vi.resetModules(); vi.unstubAllGlobals(); });
  const load = async (ok = true) => {
    vi.stubGlobal('fetch', async () => ({ ok, headers: { get: () => 'application/json' }, json: async () => rows }));
    return (await import('../src/ui/places-index.ts')).searchBuiltIn;
  };
  it('finds a society by name, tolerating a typo', async () => {
    const s = await load();
    expect((await s('sun south rayz'))[0]?.name).toBe('Sun South Rayz');
    expect((await s('sun south rays'))[0]?.name).toBe('Sun South Rayz');
    expect((await s('sun sou'))[0]?.name).toBe('Sun South Rayz');
  });
  it('finds by Gujarati name and ranks nearer places first', async () => {
    const s = await load();
    expect((await s('નવરંગ'))[0]?.name).toBe('Navrangpura');
    expect((await s('bopal', { lat: 23.0235, lon: 72.4705 }))[0]?.name).toBe('South Bopal');
  });
  it('returns nothing when the list is missing', async () => {
    const s = await load(false);
    expect(await s('bopal')).toEqual([]);
  });
});

import { compact } from '../scripts/build-places.ts';
describe('places build', () => {
  it('keeps named elements, uses centres for areas and drops duplicates', () => {
    const out = compact([
      { lat: 23.01, lon: 72.47, tags: { name: 'A', 'addr:suburb': 'Bopal' } },
      { center: { lat: 23.01, lon: 72.47 }, tags: { name: 'A' } },
      { lat: 23, lon: 72.5, tags: { shop: 'mall' } },
    ]);
    expect(out).toEqual([['A', '', 23.01, 72.47, 'Bopal']]);
  });
});
