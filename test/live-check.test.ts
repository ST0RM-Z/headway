import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { checkDenied, checkHeaders, checkVersion } from '../scripts/live-check.ts';

const good = new Headers({
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy-report-only': "default-src 'self'; frame-ancestors 'none'",
});

describe('checkHeaders', () => {
  it('passes with the security headers present', () => { expect(checkHeaders(good)).toEqual([]); });
  it('names each header that is missing or wrong', () => {
    const h = new Headers(good); h.delete('x-frame-options'); h.set('x-content-type-options', 'sniff');
    const out = checkHeaders(h);
    expect(out.join(' ')).toMatch(/x-frame-options/);
    expect(out.join(' ')).toMatch(/x-content-type-options/);
  });
  it('wants a content security policy, report-only or enforcing', () => {
    const h = new Headers(good); h.delete('content-security-policy-report-only');
    expect(checkHeaders(h).join(' ')).toMatch(/content-security-policy/);
    h.set('content-security-policy', "default-src 'self'");
    expect(checkHeaders(h)).toEqual([]);
  });
});

describe('checkVersion', () => {
  it('accepts the expected environment and, when given, the expected commit', () => {
    expect(checkVersion({ env: 'prod', sha: 'abc' }, 'prod', 'abc')).toEqual([]);
    expect(checkVersion({ env: 'prod', sha: 'abc' }, 'prod')).toEqual([]);
  });
  it('rejects another environment or commit, and junk', () => {
    expect(checkVersion({ env: 'uat', sha: 'abc' }, 'prod').length).toBe(1);
    expect(checkVersion({ env: 'prod', sha: 'abc' }, 'prod', 'zzz').length).toBe(1);
    expect(checkVersion(null, 'prod').length).toBe(1);
  });
});

describe('checkDenied', () => {
  it('passes for 401, 403 and 404 (not allowed or not there)', () => {
    for (const s of [401, 403, 404]) expect(checkDenied('events', s)).toEqual([]);
  });
  it('fails when the public key got an answer', () => {
    expect(checkDenied('events', 200)[0]).toMatch(/events.*200/);
    expect(checkDenied('admin_bus_day', 204).length).toBe(1);
  });
});

describe('the script itself', () => {
  // The pipeline runs it with plain Node, which knows nothing of the bundler's aliases such as @city.
  it('loads under plain Node', () => {
    const r = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/live-check.ts'], { encoding: 'utf8' });
    expect(r.stderr).toContain('usage: live-check.ts');
    expect(r.status).toBe(2);
  });
});
