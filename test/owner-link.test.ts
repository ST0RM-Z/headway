import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendOwnerLink } from '../src/ui/admin.ts';
import { installBrowser } from './browser-stubs.ts';

afterEach(() => vi.unstubAllGlobals());

describe('owner sign-in email', () => {
  it('never creates an account, and carries a PKCE challenge', async () => {
    const b = installBrowser('https://app.example/', () => new Response('{}', { status: 200 }));
    expect(await sendOwnerLink('Owner@Example.com')).toBe('sent');
    const [url, init] = b.fetch.mock.calls[0]! as [string, RequestInit];
    expect(url).toContain('/auth/v1/otp');
    expect(new URL(url).searchParams.get('redirect_to')).toBe('https://app.example/?next=admin');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.create_user).toBe(false);
    expect(body.email).toBe('owner@example.com');
    expect(body.code_challenge_method).toBe('s256');
    expect(String(body.code_challenge)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
  it('says so when the email could not be sent, and when the phone is offline', async () => {
    installBrowser('https://app.example/', () => new Response('{}', { status: 422 }));
    expect(await sendOwnerLink('a@b.co')).toBe('failed');
    installBrowser('https://app.example/', () => { throw new TypeError('offline'); });
    expect(await sendOwnerLink('a@b.co')).toBe('offline');
  });
});
