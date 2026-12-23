import { afterEach, describe, expect, it, vi } from 'vitest';
import { newSessionId } from '../src/ui/analytics.ts';

afterEach(() => vi.unstubAllGlobals());

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('session id', () => {
  it('uses randomUUID when the phone has it', () => {
    vi.stubGlobal('crypto', { randomUUID: () => '11111111-2222-4333-8444-555555555555' });
    expect(newSessionId()).toBe('11111111-2222-4333-8444-555555555555');
  });
  it('on an older phone makes a random one, never the same code for everybody', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } });
    const a = newSessionId(), b = newSessionId();
    expect(a).toMatch(V4); expect(b).toMatch(V4);
    expect(a).not.toBe(b);
    expect(a).not.toBe('00000000-0000-4000-8000-000000000000');
  });
});
