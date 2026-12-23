import { afterEach, describe, expect, it, vi } from 'vitest';
import { challengeFor, startFlow, takeFlow } from '../src/ui/pkce.ts';
import { installBrowser } from './browser-stubs.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('PKCE helpers', () => {
  it('makes the S256 challenge the standard says (RFC 7636 appendix B)', async () => {
    expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  it('keeps the secret on this phone and hands out only its challenge', async () => {
    const b = installBrowser('https://app.example/');
    const challenge = await startFlow('account');
    expect(b.local.keys()).toEqual(['headway.pkce']);
    const stored = JSON.parse(b.local.getItem('headway.pkce')!) as { v: string; next: string };
    expect(stored.next).toBe('account');
    expect(stored.v.length).toBeGreaterThanOrEqual(43);
    expect(await challengeFor(stored.v)).toBe(challenge);
    expect(challenge).not.toContain(stored.v);
  });
  it('gives the secret back once, and only for the flow that started it', async () => {
    installBrowser('https://app.example/');
    await startFlow('account');
    expect(takeFlow('admin')).toBeNull();
    await startFlow('account');
    expect(takeFlow('account')).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(takeFlow('account')).toBeNull();
  });
  it('forgets the secret after ten minutes', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-23T10:00:00Z'));
    installBrowser('https://app.example/');
    await startFlow('account');
    vi.setSystemTime(new Date('2026-12-23T10:11:00Z'));
    expect(takeFlow('account')).toBeNull();
  });
});
