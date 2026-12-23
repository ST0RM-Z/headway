import { vi } from 'vitest';

/** A tiny stand-in for localStorage / sessionStorage. */
export class MemStore {
  private m = new Map<string, string>();
  getItem(k: string): string | null { return this.m.has(k) ? this.m.get(k)! : null; }
  setItem(k: string, v: string): void { this.m.set(k, String(v)); }
  removeItem(k: string): void { this.m.delete(k); }
  get size(): number { return this.m.size; }
  keys(): string[] { return [...this.m.keys()]; }
}

export type Fake = { local: MemStore; session: MemStore; loc: { origin: string; pathname: string; search: string; hash: string; href: string }; urls: string[]; fetch: ReturnType<typeof vi.fn> };

/** Installs fake browser globals for one test. `url` is the address the page was opened at. */
export function installBrowser(url: string, respond: (u: string, init?: RequestInit) => Response | Promise<Response> = () => new Response('{}', { status: 500 })): Fake {
  const u = new URL(url);
  const loc = { origin: u.origin, pathname: u.pathname, search: u.search, hash: u.hash, href: u.href };
  const urls: string[] = [];
  const local = new MemStore(), session = new MemStore();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init));
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('location', loc);
  vi.stubGlobal('history', { replaceState: (_s: unknown, _t: string, to: string) => { urls.push(to); } });
  vi.stubGlobal('fetch', fetch);
  return { local, session, loc, urls, fetch };
}

export const fakeJwt = (claims: Record<string, unknown>): string => {
  const b = (o: unknown): string => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'HS256' })}.${b(claims)}.sig`;
};
