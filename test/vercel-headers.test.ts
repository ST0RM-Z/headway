import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Rule = { source: string; headers: { key: string; value: string }[] };
const cfg = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')) as { headers: Rule[] };
const all = cfg.headers.find((r) => r.source === '/(.*)');
const h = (k: string): string | undefined => all?.headers.find((x) => x.key.toLowerCase() === k.toLowerCase())?.value;

describe('vercel.json security headers', () => {
  it('keeps the service worker and manifest uncached', () => {
    expect(cfg.headers.find((r) => r.source === '/sw.js')?.headers[0]).toEqual({ key: 'Cache-Control', value: 'no-cache' });
    expect(cfg.headers.find((r) => r.source === '/manifest.webmanifest')).toBeTruthy();
  });
  it('sets the basic protections on every page', () => {
    expect(h('X-Content-Type-Options')).toBe('nosniff');
    expect(h('X-Frame-Options')).toBe('DENY');
    expect(h('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(h('Strict-Transport-Security')).toMatch(/max-age=31536000/);
    expect(h('Permissions-Policy')).toBe('camera=(), microphone=(), geolocation=(self)');
  });
  it('starts the content policy in report-only mode, so a missed source only warns', () => {
    expect(h('Content-Security-Policy')).toBeUndefined();
    const csp = h('Content-Security-Policy-Report-Only')!;
    expect(csp).toBeTruthy();
    for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "worker-src 'self' blob:"]) expect(csp).toContain(d);
    expect(csp).toMatch(/img-src [^;]*blob:/);
    expect(csp).toMatch(/script-src 'self'(;| )/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
  });
  it('lets the app talk to exactly the services it uses', () => {
    const connect = h('Content-Security-Policy-Report-Only')!.split(';').map((s) => s.trim()).find((s) => s.startsWith('connect-src'))!;
    expect(connect).toContain('https://gizesrifzmtwqzxobnny.supabase.co');
    expect(connect).not.toContain('*');
  });
});
