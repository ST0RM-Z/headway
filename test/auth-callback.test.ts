import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureAuthSession } from '../src/ui/auth-callback.ts';
import { signInWithGoogle } from '../src/ui/account.ts';
import { challengeFor, startFlow } from '../src/ui/pkce.ts';
import { fakeJwt, installBrowser } from './browser-stubs.ts';

afterEach(() => vi.unstubAllGlobals());

const session = (email: string): Response => new Response(JSON.stringify({ access_token: fakeJwt({ sub: 'u1', email }), refresh_token: 'r1', expires_in: 3600 }), { status: 200, headers: { 'content-type': 'application/json' } });
const tokenCalls = (b: { fetch: { mock: { calls: unknown[][] } } }): unknown[][] => b.fetch.mock.calls.filter((c) => String(c[0]).includes('/auth/v1/token'));

describe('coming back from sign-in', () => {
  it('ignores a crafted link that carries a session in the address (session fixation)', async () => {
    const b = installBrowser('https://app.example/?next=account#access_token=fake&refresh_token=fake&expires_in=3600');
    expect(await captureAuthSession()).toBeNull();
    expect(b.local.getItem('headway.acct')).toBeNull();
    expect(b.session.getItem('headway.admin')).toBeNull();
    expect(b.fetch).not.toHaveBeenCalled();
    expect(b.urls.at(-1)).toBe('/');
  });

  it('ignores a crafted ?code= when this phone never started a sign-in, and does not call the server', async () => {
    const b = installBrowser('https://app.example/?next=account&code=attacker_code');
    expect(await captureAuthSession()).toBeNull();
    expect(tokenCalls(b)).toHaveLength(0);
    expect(b.local.getItem('headway.acct')).toBeNull();
    expect(b.urls.at(-1)).not.toContain('code=');
  });

  it('exchanges a code for a session when the secret matches, then forgets the secret and tidies the address', async () => {
    const b = installBrowser('https://app.example/?next=account&code=good_code', () => session('rider@example.com'));
    await startFlow('account');
    const verifier = (JSON.parse(b.local.getItem('headway.pkce')!) as { v: string }).v;
    expect(await captureAuthSession()).toBe('account');
    const call = tokenCalls(b)[0]!;
    expect(String(call[0])).toContain('grant_type=pkce');
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ auth_code: 'good_code', code_verifier: verifier });
    const saved = JSON.parse(b.local.getItem('headway.acct')!) as { uid: string; email: string; refresh: string };
    expect(saved).toMatchObject({ uid: 'u1', email: 'rider@example.com', refresh: 'r1' });
    expect(b.local.getItem('headway.pkce')).toBeNull();
    expect(b.urls.at(-1)).toBe('/#/account');
  });

  it('cannot be replayed: the same link a second time does nothing', async () => {
    const b = installBrowser('https://app.example/?next=account&code=good_code', () => session('rider@example.com'));
    await startFlow('account');
    await captureAuthSession();
    b.local.removeItem('headway.acct');
    expect(await captureAuthSession()).toBeNull();
    expect(tokenCalls(b)).toHaveLength(1);
    expect(b.local.getItem('headway.acct')).toBeNull();
  });

  it('refuses a code for the owner screen when the secret was made for the account screen', async () => {
    const b = installBrowser('https://app.example/?next=admin&code=c');
    await startFlow('account');
    expect(await captureAuthSession()).toBeNull();
    expect(tokenCalls(b)).toHaveLength(0);
  });

  it('keeps the owner session for this tab only', async () => {
    const b = installBrowser('https://app.example/?next=admin&code=c', () => session('owner@example.com'));
    await startFlow('admin');
    expect(await captureAuthSession()).toBe('admin');
    expect(JSON.parse(b.session.getItem('headway.admin')!)).toMatchObject({ email: 'owner@example.com' });
    expect(b.local.getItem('headway.acct')).toBeNull();
    expect(b.urls.at(-1)).toBe('/#/admin');
  });

  it('stores nothing when the server refuses the code', async () => {
    const b = installBrowser('https://app.example/?next=account&code=c', () => new Response('{"error":"bad"}', { status: 400 }));
    await startFlow('account');
    expect(await captureAuthSession()).toBeNull();
    expect(b.local.getItem('headway.acct')).toBeNull();
    expect(b.local.getItem('headway.pkce')).toBeNull();
  });

  it('does nothing on an ordinary page load', async () => {
    const b = installBrowser('https://app.example/#/go');
    expect(await captureAuthSession()).toBeNull();
    expect(b.fetch).not.toHaveBeenCalled();
    expect(b.urls).toHaveLength(0);
  });
});

describe('starting Google sign-in', () => {
  it('sends only the challenge to Google and keeps the secret here', async () => {
    const b = installBrowser('https://app.example/');
    signInWithGoogle();
    await vi.waitFor(() => expect(b.loc.href).toContain('/auth/v1/authorize'));
    const u = new URL(b.loc.href);
    expect(u.searchParams.get('provider')).toBe('google');
    expect(u.searchParams.get('code_challenge_method')).toBe('s256');
    expect(u.searchParams.get('redirect_to')).toBe('https://app.example/?next=account');
    const v = (JSON.parse(b.local.getItem('headway.pkce')!) as { v: string }).v;
    expect(u.searchParams.get('code_challenge')).toBe(await challengeFor(v));
    expect(b.loc.href).not.toContain(v);
  });
});
