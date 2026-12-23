import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SERVICES } from '../src/config.ts';

const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
const textFiles = tracked.filter((f) => !/\.(png|jpg|jpeg|webp|ico|woff2?|gz|map|lock)$/i.test(f) && !f.startsWith('public/demo/') && f !== 'package-lock.json');
const read = (f: string): string => readFileSync(f, 'utf8');
const join = (...p: string[]): string => p.join(''); // keeps the patterns below from matching this very file

describe('no secrets in git', () => {
  const PATTERNS: [string, RegExp][] = [
    ['Supabase secret key', new RegExp(join('sb_', 'secret_[A-Za-z0-9_-]{10,}'))],
    ['private key block', new RegExp(join('-----BEGIN ', '(RSA |EC |OPENSSH |)PRIVATE KEY-----'))],
    ['Google client secret', new RegExp(join('GOC', 'SPX-[A-Za-z0-9_-]{10,}'))],
    ['GitHub token', new RegExp(join('gh', '[pousr]_[A-Za-z0-9]{30,}') + '|' + join('github_', 'pat_[A-Za-z0-9_]{30,}'))],
    ['Anthropic key', new RegExp(join('sk-', 'ant-[A-Za-z0-9_-]{20,}'))],
    ['AWS access key', new RegExp(join('AK', 'IA[0-9A-Z]{16}'))],
    ['Slack token', new RegExp(join('xox', '[baprs]-[A-Za-z0-9-]{10,}'))],
  ];
  for (const [name, re] of PATTERNS) {
    it(`has no ${name}`, () => {
      const hits = textFiles.filter((f) => re.test(read(f)));
      expect(hits, `${name} found in: ${hits.join(', ')}`).toEqual([]);
    });
  }

  it('has no JWT whose role is anything but anon or authenticated (a service key is a JWT with role service_role)', () => {
    const jwt = /eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{5,}/g;
    const bad: string[] = [];
    for (const f of textFiles) {
      for (const m of read(f).matchAll(jwt)) {
        try { const role = (JSON.parse(Buffer.from(m[1]!, 'base64url').toString()) as { role?: string }).role; if (role && role !== 'anon' && role !== 'authenticated') bad.push(`${f}: role ${role}`); } catch { /* not a real token */ }
      }
    }
    expect(bad).toEqual([]);
  });

  it('tracks no environment, key or local-settings files', () => {
    const bad = tracked.filter((f) => /(^|\/)\.env(\.|$)|\.pem$|\.p12$|\.key$|id_rsa|settings\.local\.json$|service-account.*\.json$/i.test(f));
    expect(bad).toEqual([]);
  });
});

describe('the app never builds markup from text', () => {
  const src = tracked.filter((f) => f.startsWith('src/') && f.endsWith('.ts'));
  for (const [name, re] of [['innerHTML or outerHTML', /\.(inner|outer)HTML\s*=/], ['insertAdjacentHTML', /insertAdjacentHTML\s*\(/], ['document.write', /document\.write\s*\(/], ['eval', /\beval\s*\(/], ['new Function', /new\s+Function\s*\(/], ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/]] as const) {
    it(`has no ${name}`, () => {
      const hits = src.filter((f) => re.test(read(f)));
      expect(hits, `${name} in: ${hits.join(', ')}`).toEqual([]);
    });
  }
});

describe('security headers (vercel.json)', () => {
  const cfg = JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
  const all = cfg.headers.find((h) => h.source === '/(.*)')!.headers;
  const val = (k: string): string => all.find((h) => h.key.toLowerCase() === k.toLowerCase())?.value ?? '';
  const csp = val('Content-Security-Policy') || val('Content-Security-Policy-Report-Only');
  const directive = (d: string): string => csp.split(';').map((x) => x.trim()).find((x) => x.startsWith(`${d} `)) ?? '';

  it('blocks sniffing, framing and leaky referrers', () => {
    expect(val('X-Content-Type-Options')).toBe('nosniff');
    expect(val('X-Frame-Options')).toBe('DENY');
    expect(val('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });
  it('has a content security policy that forbids inline script, eval, plugins and framing', () => {
    expect(csp).not.toBe('');
    expect(directive('script-src')).toBe("script-src 'self'");
    expect(csp).not.toMatch(/unsafe-eval/);
    expect(directive('object-src')).toBe("object-src 'none'");
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    expect(directive('base-uri')).toBe("base-uri 'self'");
    expect(directive('default-src')).toBe("default-src 'self'");
  });
  it('allows connections only to the services the app is built to use', () => {
    const allowed = new Set(Object.values(SERVICES).map((s) => `https://${s.host}`));
    const origins = directive('connect-src').split(/\s+/).filter((x) => x.startsWith('https://'));
    for (const o of origins) expect(allowed.has(o), `${o} is allowed by the policy but is not a service in config.ts`).toBe(true);
    for (const s of Object.values(SERVICES)) if (s.host !== 'tiles.openfreemap.org' || true) expect(directive('connect-src'), `${s.host} is used by the app but missing from connect-src`).toContain(`https://${s.host}`);
  });
  it('never allows a wildcard or plain http source', () => {
    expect(csp).not.toMatch(/\s\*(\s|;|$)/);
    expect(csp).not.toMatch(/\shttp:\/\//);
  });
});
