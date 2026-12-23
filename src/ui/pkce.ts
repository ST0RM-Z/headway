/**
 * PKCE for sign-in. The phone makes a random secret, sends Google/Supabase only its SHA-256 "challenge", and must show
 * the secret to turn the returned code into a session. A link someone else crafted has no matching secret here, so it
 * cannot sign this phone in as somebody else.
 * The secret lives in localStorage (not sessionStorage) because the owner's email link opens in a new tab.
 * It is single use and lasts ten minutes.
 */
const KEY = 'headway.pkce';
const MAX_AGE = 10 * 60_000;
export type Next = 'account' | 'admin';

export const toBase64Url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function challengeFor(verifier: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** Makes and remembers a secret for this sign-in, and returns the challenge to send out. */
export async function startFlow(next: Next): Promise<string> {
  const v = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  try { localStorage.setItem(KEY, JSON.stringify({ v, next, t: Date.now() })); } catch { /* private mode: sign-in cannot finish, the page says so */ }
  return challengeFor(v);
}

/** The secret for a sign-in that really started here, for this screen, in the last ten minutes. It is removed either way. */
export function takeFlow(next: Next): string | null {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); localStorage.removeItem(KEY); } catch { return null; }
  try {
    const f = JSON.parse(raw ?? '') as { v?: string; next?: string; t?: number };
    return typeof f.v === 'string' && f.next === next && typeof f.t === 'number' && Date.now() - f.t <= MAX_AGE ? f.v : null;
  } catch { return null; }
}
