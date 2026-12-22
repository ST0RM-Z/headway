import type { LatLon, Stop, Timetable } from './types.ts';
import { distanceMetres } from './geo.ts';

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const COMBINING_LATIN = /[\u0300-\u036f]/g;
const INDIC = /[\u0900-\u097F\u0A80-\u0AFF]/;

/** Lowercase, strip zero-width marks, strip Latin accents (never Indic matras), collapse punctuation. */
export function normalize(text: string): string {
  let t = text.normalize('NFKC').replace(ZERO_WIDTH, '');
  // Strip accents only on non-Indic characters so Gujarati/Hindi vowel signs survive.
  t = [...t]
    .map((ch) => (INDIC.test(ch) ? ch : ch.normalize('NFD').replace(COMBINING_LATIN, '').toLowerCase()))
    .join('');
  return t.replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
}

/** Fold common spelling variants of Indian place names so "gita" finds "Geeta". */
export function fold(text: string): string {
  return text
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1');
}

function key(text: string): string {
  return fold(normalize(text));
}

/** True when a and b differ by exactly one insertion, deletion, substitution or adjacent swap. */
export function withinOne(a: string[], b: string[]): boolean {
  if (a.length === b.length) {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (i === a.length) return false; // identical
    if (a[i + 1] === b[i] && a[i] === b[i + 1]) {
      let j = i + 2;
      while (j < a.length && a[j] === b[j]) j++;
      if (j === a.length) return true; // swap
    }
    let j = i + 1;
    while (j < a.length && a[j] === b[j]) j++;
    return j === a.length; // substitution
  }
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  if (l.length - s.length !== 1) return false;
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  for (let j = i; j < s.length; j++) if (s[j] !== l[j + 1]) return false;
  return true;
}

type Entry = { stop: number; name: string; words: string[]; wordChars: string[][]; whole: string };
type Index = { entries: Entry[] };
const cache = new WeakMap<Timetable, Index>();

function indexFor(tt: Timetable): Index {
  let ix = cache.get(tt);
  if (ix) return ix;
  ix = {
    entries: tt.stops.map((s, i) => {
      const whole = key(s.name);
      const words = whole.split(' ').filter(Boolean);
      return { stop: i, name: s.name, words, wordChars: words.map((w) => [...w]), whole };
    }),
  };
  cache.set(tt, ix);
  return ix;
}

/** Rank: 0 exact, 1 name prefix, 2 word prefix, 3 typo. Lower is better. */
function rank(e: Entry, q: string, qWords: string[], qChars: string[]): number {
  if (e.whole === q) return 0;
  if (e.whole.startsWith(q)) return 1;
  // every query word is a prefix of a distinct-or-same word of the name
  if (qWords.every((qw) => e.words.some((w) => w.startsWith(qw)))) return 2;
  if (qChars.length >= 4 && qWords.length === 1) {
    for (const wc of e.wordChars) {
      // typo in a whole word or in a prefix of a longer word
      for (const len of [qChars.length - 1, qChars.length, qChars.length + 1]) {
        if (len > 0 && len <= wc.length && withinOne(qChars, wc.slice(0, len))) return 3;
      }
    }
  }
  return 99;
}

/** Stops matching typed text, best first; stops sharing a name are all returned, nearest first when `near` is given. */
export function searchStops(tt: Timetable, text: string, limit = 8, near?: LatLon): Stop[] {
  const q = key(text);
  if (!q) return [];
  const qWords = q.split(' ').filter(Boolean);
  const qChars = [...q];
  const hits: { stop: number; r: number; d: number; name: string }[] = [];
  for (const e of indexFor(tt).entries) {
    const r = rank(e, q, qWords, qChars);
    if (r === 99) continue;
    const s = tt.stops[e.stop] as Stop;
    hits.push({ stop: e.stop, r, d: near ? distanceMetres(near, s) : 0, name: e.name });
  }
  hits.sort((a, b) => a.r - b.r || a.d - b.d || a.name.localeCompare(b.name) || a.stop - b.stop);
  return hits.slice(0, limit).map((h) => tt.stops[h.stop] as Stop);
}

export type StopHit = { index: number; stop: Stop };

/** Same as searchStops but returns indices as well (the router works on indices). */
export function searchStopIndices(tt: Timetable, text: string, limit = 8, near?: LatLon): StopHit[] {
  const q = key(text);
  if (!q) return [];
  const found = searchStops(tt, text, limit, near);
  const byRef = new Map(tt.stops.map((s, i) => [s, i] as const));
  return found.map((stop) => ({ index: byRef.get(stop) as number, stop }));
}

/** Routes whose short or long name contains the typed text. */
export function searchRoutes(tt: Timetable, text: string, limit = 20): number[] {
  const q = normalize(text);
  if (!q) return [];
  const out: { i: number; r: number }[] = [];
  tt.routes.forEach((r, i) => {
    const short = normalize(r.short);
    const long = normalize(r.long);
    if (short === q) out.push({ i, r: 0 });
    else if (short.startsWith(q)) out.push({ i, r: 1 });
    else if (long.includes(q)) out.push({ i, r: 2 });
  });
  out.sort((a, b) => a.r - b.r || (tt.routes[a.i] as { short: string }).short.localeCompare((tt.routes[b.i] as { short: string }).short, 'en', { numeric: true }));
  return out.slice(0, limit).map((o) => o.i);
}
