import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSavedPlace, inArea, KINDS, listSavedPlaces, saveSavedPlace } from '../src/ui/saved-places.ts';
import { installBrowser } from './browser-stubs.ts';
import { SERVICES } from '../src/config.ts';

afterEach(() => vi.unstubAllGlobals());
const S = { access: 'tok', uid: 'u1' };
const BASE = SERVICES.reports.url;

describe('the area', () => {
  it('accepts Ahmedabad, Gandhinagar and GIFT City', () => {
    expect(inArea(23.0225, 72.5714)).toBe(true);
    expect(inArea(23.22, 72.65)).toBe(true);
    expect(inArea(23.16, 72.68)).toBe(true);
  });
  it('refuses Mumbai, nonsense and NaN', () => {
    expect(inArea(19.076, 72.8777)).toBe(false);
    expect(inArea(Number.NaN, 72.5)).toBe(false);
    expect(inArea(23, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('kinds', () => {
  it('are home, work and gym, in that order', () => expect(KINDS.map((k) => k.id)).toEqual(['home', 'work', 'gym']));
});

describe('listSavedPlaces', () => {
  it('asks for the signed-in rider only and keeps well-formed rows', async () => {
    const f = installBrowser('https://x.test/', () => new Response(JSON.stringify([
      { kind: 'home', name: 'Bopal', lat: 23.02, lon: 72.46 },
      { kind: 'school', name: 'Nope', lat: 23, lon: 72.5 },
      { kind: 'work', name: 'Bad', lat: 'x', lon: 72.5 },
      { kind: 'gym', name: 'Gym', lat: 23.03, lon: 72.51 },
    ]), { status: 200 }));
    const rows = await listSavedPlaces(S);
    expect(rows.map((r) => r.kind)).toEqual(['home', 'gym']);
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}/rest/v1/saved_places?select=kind,name,lat,lon`);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer tok' });
  });
  it('gives an empty list, not an error, when offline or refused', async () => {
    installBrowser('https://x.test/', () => new Response('no', { status: 401 }));
    expect(await listSavedPlaces(S)).toEqual([]);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await listSavedPlaces(S)).toEqual([]);
  });
});

describe('saveSavedPlace', () => {
  it('upserts one row for this rider and kind', async () => {
    const f = installBrowser('https://x.test/', () => new Response('', { status: 201 }));
    expect(await saveSavedPlace(S, { kind: 'home', name: '  Navrangpura  ', lat: 23.0364, lon: 72.5614 })).toBe('ok');
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}/rest/v1/saved_places?on_conflict=user_id,kind`);
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).headers).toMatchObject({ Prefer: 'resolution=merge-duplicates,return=minimal' });
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ user_id: 'u1', kind: 'home', name: 'Navrangpura', lat: 23.0364, lon: 72.5614 });
  });
  it('cuts a long name to 60 characters', async () => {
    const f = installBrowser('https://x.test/', () => new Response('', { status: 201 }));
    await saveSavedPlace(S, { kind: 'gym', name: 'x'.repeat(100), lat: 23, lon: 72.5 });
    expect(JSON.parse(String((f.fetch.mock.calls[0]![1] as RequestInit).body)).name).toHaveLength(60);
  });
  it('refuses a place outside the area without asking the server', async () => {
    const f = installBrowser('https://x.test/');
    expect(await saveSavedPlace(S, { kind: 'work', name: 'Gateway of India', lat: 18.922, lon: 72.8347 })).toBe('outside');
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it('refuses an empty name', async () => {
    const f = installBrowser('https://x.test/');
    expect(await saveSavedPlace(S, { kind: 'work', name: '   ', lat: 23, lon: 72.5 })).toBe('error');
    expect(f.fetch).not.toHaveBeenCalled();
  });
  it('reports a server error', async () => {
    installBrowser('https://x.test/', () => new Response('boom', { status: 500 }));
    expect(await saveSavedPlace(S, { kind: 'home', name: 'A', lat: 23, lon: 72.5 })).toBe('error');
  });
});

describe('clearSavedPlace', () => {
  it('deletes only this rider and this kind', async () => {
    const f = installBrowser('https://x.test/', () => new Response(null, { status: 204 }));
    expect(await clearSavedPlace(S, 'home')).toBe(true);
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(String(url)).toBe(`${BASE}/rest/v1/saved_places?user_id=eq.u1&kind=eq.home`);
    expect((init as RequestInit).method).toBe('DELETE');
  });
  it('says false when it failed', async () => {
    installBrowser('https://x.test/', () => new Response('', { status: 500 }));
    expect(await clearSavedPlace(S, 'gym')).toBe(false);
  });
});
