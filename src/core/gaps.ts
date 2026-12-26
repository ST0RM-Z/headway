import { fold, normalize, withinOne } from './search.ts';

/** Turns the raw "searches that found nothing" list into a to-add list for OpenStreetMap. */
export type Miss = { q: string; n: number; visits: number };
export type Gap = { q: string; variants: string[]; n: number; area: string | null; home: boolean };

/** Localities recognised inside a search. Events carry no location, so the typed words are all there is. */
const AREAS = [
  'South Bopal', 'Bopal', 'Ambli', 'Shela', 'Shilaj', 'Satellite', 'Jodhpur', 'Prahlad Nagar', 'Vejalpur', 'Makarba', 'Sarkhej', 'Juhapura',
  'Bodakdev', 'Thaltej', 'Vastrapur', 'Memnagar', 'Gurukul', 'Ghatlodia', 'Sola', 'Science City', 'Gota', 'Jagatpur', 'Vaishno Devi', 'Chandlodia',
  'Ranip', 'Chandkheda', 'Motera', 'Sabarmati', 'Naranpura', 'Navrangpura', 'Usmanpura', 'Ambawadi', 'Ellisbridge', 'Paldi', 'Vasna', 'Shahibaug',
  'Asarwa', 'Bapunagar', 'Naroda', 'Nikol', 'Odhav', 'Vastral', 'Ramol', 'Gomtipur', 'Khokhra', 'Maninagar', 'Isanpur', 'Vatva', 'Narol', 'Lambha',
];

const HOME = /\b(society|soc|residency|residences?|apartments?|appartments?|apts?|flats?|bungalows?|tenements?|duplex|enclave|heights|villas?|homes?|row house)\b|સોસાયટી|फ्लैट|सोसायटी/i;
/** "B-204", "A 12", "flat no 7", "12/3" at the start: a house number is personal and useless for the map. */
const HOUSE_NO = /^\s*(?:(?:flat|house|block|plot)\s*(?:no\.?)?\s*)?(?:[a-z]\s*[-/]?\s*\d+|\d+(?:\s*[-/]\s*[a-z0-9]+)?)[\s,.-]+(?=\S)/i;

const key = (s: string): string => fold(normalize(s));
const AREA_KEYS = AREAS.map((name) => ({ name, k: ` ${key(name)} ` }));

export const tidy = (q: string): string => q.replace(HOUSE_NO, '').replace(/\s+/g, ' ').trim();
export const areaOf = (q: string): string | null => AREA_KEYS.find((a) => ` ${key(q)} `.includes(a.k))?.name ?? null;

/** Same place typed twice: identical after folding, a half-typed start of it, or one letter off. */
function same(short: string, long: string): boolean {
  if (short === long) return true;
  if (short.length >= 4 && long.startsWith(short) && !/^ \S/.test(long.slice(short.length))) return true;
  return short.length >= 6 && withinOne([...short], [...long]);
}

export function groupMisses(misses: Miss[]): Gap[] {
  const rows = misses
    .map((m) => ({ ...m, q: tidy(m.q) }))
    .filter((m) => m.q.length >= 3)
    .map((m) => ({ ...m, k: key(m.q) }))
    .sort((a, b) => b.k.length - a.k.length || b.n - a.n); // longest first, so half-typed words fold into the full name
  const groups: (Gap & { k: string })[] = [];
  for (const r of rows) {
    const g = groups.find((x) => same(r.k, x.k));
    if (g) { g.n += r.n; if (!g.variants.includes(r.q)) g.variants.push(r.q); continue; }
    groups.push({ k: r.k, q: r.q, variants: [r.q], n: r.n, area: areaOf(r.q), home: HOME.test(r.q) });
  }
  return groups.map(({ k: _k, ...g }) => g).sort((a, b) => b.n - a.n || a.q.localeCompare(b.q));
}

/** Spreadsheet export. Cells that a spreadsheet would run as a formula are prefixed, since anyone can type a search. */
export function gapsCsv(gaps: Gap[]): string {
  const cell = (v: string): string => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const lines = gaps.map((g) => [cell(g.q), g.n, cell(g.area ?? ''), g.home ? 'yes' : 'no', cell(g.variants.join('; '))].join(','));
  return ['search,times,area,looks_residential,typed_as', ...lines].join('\n');
}
