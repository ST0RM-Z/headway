import { afterEach, describe, expect, it, vi } from 'vitest';
import { remove, send } from '../src/ui/live.ts';
import { fakeJwt, installBrowser } from './browser-stubs.ts';

afterEach(() => vi.unstubAllGlobals());

const signedIn = (b: ReturnType<typeof installBrowser>): void => {
  b.local.setItem('headway.acct', JSON.stringify({ access: fakeJwt({ sub: 'u1' }), refresh: 'r', expires: Date.now() + 3600e3, uid: 'u1', email: 'me@example.com' }));
};

describe('sharing a ride', () => {
  it('writes one row per rider: a new trip replaces the old one', async () => {
    const b = installBrowser('https://app.example/', () => new Response('', { status: 201 }));
    signedIn(b);
    await send('D7|0|123', 1234.6);
    const [url, init] = b.fetch.mock.calls[0]! as [string, RequestInit];
    expect(new URL(url).searchParams.get('on_conflict')).toBe('user_id');
    expect(JSON.parse(String(init.body))).toEqual({ user_id: 'u1', trip_key: 'D7|0|123', progress: 1235 });
  });
  it('stops sharing only the trip it is asked about, so it cannot remove a newer one', async () => {
    const b = installBrowser('https://app.example/', () => new Response('', { status: 204 }));
    signedIn(b);
    await remove('D7|0|123');
    const [url, init] = b.fetch.mock.calls[0]! as [string, RequestInit];
    expect((init.method)).toBe('DELETE');
    expect(url).toContain('user_id=eq.u1');
    expect(url).toContain(`trip_key=eq.${encodeURIComponent('D7|0|123')}`);
  });
});
