import { icon } from './icons.ts';
import { distanceMetres, nextDepartures, nowEpoch, searchStopIndices, formatClock, localParts } from '../core/index.ts';
import type { Departure, LatLon, Timetable } from '../core/types.ts';
import { clear, debounce, h } from './dom.ts';
import { badge, lookups, stopHref } from './format.ts';
import { onLeave } from './lifecycle.ts';
import { encodePlace, lastKnownFix, locate } from './place.ts';
import { searchPlaces, type Found } from './geocode.ts';
import { searchBuiltIn } from './places-index.ts';
import { getSaved } from './saved.ts';
import { CITY_CENTRE, addStops, createMap, fit, type MapView } from './map.ts';
import { scheduleNote } from './banner.ts';
import { lineHref } from './screens-ride.ts';

/** "Now", "5", "12", then a clock time once it is more than an hour away. */
export function minutesText(departs: number, now: number): { text: string; unit: string } {
  const m = Math.round((departs - now) / 60);
  if (m <= 0) return { text: 'Now', unit: '' };
  if (m < 60) return { text: String(m), unit: 'min' };
  const p = localParts(departs);
  return { text: formatClock(p.sec), unit: '' };
}

type Group = { route: number; headsign: string; pattern: number; times: number[] };

/** Next departures at a stop, grouped by route and direction, a few times each. */
function groups(deps: Departure[]): Group[] {
  const map = new Map<string, Group>();
  for (const d of deps) {
    const k = `${d.route}|${d.headsign}`;
    let g = map.get(k);
    if (!g) map.set(k, (g = { route: d.route, headsign: d.headsign, pattern: d.pattern, times: [] }));
    if (g.times.length < 3) g.times.push(d.departs);
  }
  return [...map.values()].sort((a, b) => (a.times[0] as number) - (b.times[0] as number));
}

/** The next bus large, with its own unit; later buses in a small "then 16, 31 min" line. */
function depTimes(times: number[], now: number): HTMLElement {
  const first = minutesText(times[0] as number, now);
  const later = times.slice(1).map((t) => minutesText(t, now));
  const allMin = later.length > 0 && later.every((m) => m.unit === 'min');
  const laterText = later.map((m) => m.text).join(', ') + (allMin ? ' min' : '');
  return h('span', { class: 'mins' },
    h('span', { class: 'first' }, first.text, first.unit ? h('small', null, ` ${first.unit}`) : null),
    later.length ? h('span', { class: 'next' }, 'then ' + laterText) : null);
}

function stopCard(tt: Timetable, idx: number, metres: number | null, now: number): HTMLElement {
  const s = tt.stops[idx]!;
  const gs = groups(nextDepartures(tt, idx, now, 24)).slice(0, 4);
  const dist = metres === null ? null : metres < 1000 ? `${Math.max(10, Math.round(metres / 10) * 10)} m` : `${(metres / 1000).toFixed(1)} km`;
  return h('section', { class: 'card stopcard' },
    h('a', { class: 'stophead', href: stopHref(s.id) }, h('strong', null, s.name), dist ? h('span', { class: 'dist' }, dist) : null),
    gs.length === 0
      ? h('p', { class: 'hint' }, 'No scheduled departures soon.')
      : h('ul', { class: 'rows' }, gs.map((g) => h('li', { class: 'deprow' }, h('a', { class: 'dep', href: lineHref(tt.routes[g.route]!.id, g.pattern, s.id) },
          badge(tt, g.route),
          h('span', { class: 'to' }, g.headsign || 'Terminus'),
          depTimes(g.times, now))))));
}

function nearest(tt: Timetable, at: LatLon, n: number): { index: number; m: number }[] {
  const all: { index: number; m: number }[] = [];
  for (let i = 0; i < tt.stops.length; i++) {
    const m = distanceMetres(at, tt.stops[i]!);
    if (m <= 1500) all.push({ index: i, m });
  }
  all.sort((a, b) => a.m - b.m);
  // Several platforms of one place share a name: keep the nearest of each.
  const seen = new Set<string>();
  return all.filter((x) => (seen.has(tt.stops[x.index]!.name) ? false : (seen.add(tt.stops[x.index]!.name), true))).slice(0, n);
}

export function renderHome(tt: Timetable): HTMLElement {
  const results = h('ul', { class: 'results', hidden: true });
  const input = h('input', { type: 'search', placeholder: 'Where to?', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Where to?', enterKeyHint: 'search' });
  // Offline results show on every keystroke; the online lookup waits for a short pause and fills in after.
  let seq = 0;
  const shown = new Set<string>();
  const addPlace = (f: Found): void => {
    const key = `${f.name.toLowerCase()}|${f.lat.toFixed(3)}|${f.lon.toFixed(3)}`;
    if (shown.has(key) || shown.size >= 8) return;
    shown.add(key);
    const t = encodePlace({ kind: 'gps', lat: f.lat, lon: f.lon, name: f.name });
    results.appendChild(h('li', null, h('a', { class: 'go', href: `#/go?t=${encodeURIComponent(t)}` },
      h('span', { class: 'pin', 'aria-hidden': 'true' }, icon('nearby', 18)), h('span', null, f.name, f.detail ? ` · ${f.detail}` : ''), h('small', null, 'Directions'))));
  };
  const online = debounce((text: string, id: number) => {
    if (id !== seq) return;
    void searchPlaces(text, lastKnownFix()).then((rows) => { if (id === seq) rows.forEach(addPlace); });
  }, 300);
  const search = (): void => {
    const text = input.value.trim();
    const id = ++seq;
    shown.clear();
    clear(results);
    if (!text) { results.hidden = true; return; }
    const hits = searchStopIndices(tt, text, 8, lastKnownFix() ?? undefined);
    if (hits.length === 0) results.appendChild(h('li', { class: 'empty' }, 'No matching stops'));
    for (const { stop } of hits) {
      results.appendChild(h('li', null,
        h('a', { class: 'go', href: `#/go?t=${encodeURIComponent(`s:${stop.id}`)}` }, h('span', { class: 'pin', 'aria-hidden': 'true' }, icon('bus', 18)), h('span', null, stop.name), h('small', null, 'Directions')),
        h('a', { class: 'deps', href: stopHref(stop.id), 'aria-label': `Departures at ${stop.name}` }, 'Buses')));
    }
    results.hidden = false;
    if (text.length >= 3) {
      void searchBuiltIn(text, lastKnownFix()).then((own) => { if (id === seq) own.forEach(addPlace); });
      if (navigator.onLine) online(text, id);
    }
  };
  input.addEventListener('input', search);

  const feed = h('div', { class: 'feed' });
  const note = h('p', { class: 'hint', role: 'status' });
  let fix: LatLon | null = lastKnownFix();
  let view: MapView | null = null;
  let left = false;
  onLeave(() => { left = true; view?.destroy(); });

  const mapEl = h('div', { class: 'map', 'aria-label': 'Map of stops' });
  const status = h('p', { class: 'hint maperr', role: 'status', hidden: true });
  const where = async () => {
    note.textContent = 'Finding you…';
    const r = await locate();
    if (!r.ok) { note.textContent = r.reason; status.textContent = r.reason; status.hidden = false; return; }
    note.textContent = ''; status.hidden = true;
    fix = r.at;
    view?.showUser(r.at);
    if (view) fit(view, [r.at, ...nearest(tt, r.at, 3).map((n) => tt.stops[n.index]!)], 70);
    draw();
  };
  const fab = h('button', { class: 'fab', type: 'button', 'aria-label': 'Show my location', on: { click: () => void where() } }, icon('locate', 26));
  const wrap = h('div', { class: 'mapwrap' }, mapEl, fab, status);
  void createMap(mapEl, fix ?? CITY_CENTRE, fix ? 15 : 12, true, true).then((v) => {
    if (!v) { wrap.classList.add('nomap'); return; }
    if (left) { v.destroy(); return; }
    view = v;
    addStops(v, tt, (id) => { location.hash = stopHref(id).slice(1); });
    if (fix) v.showUser(fix);
  });
  // If location was already allowed for this site, use it without asking again.
  try {
    void navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted' && !fix) void where(); });
  } catch { /* permissions API missing: the button still works */ }

  const draw = () => {
    clear(feed);
    const now = nowEpoch();
    const ids = lookups(tt).stops;
    const saved = getSaved().map((id) => ids.get(id)).filter((i): i is number => i !== undefined);
    if (saved.length) {
      feed.appendChild(h('h2', { class: 'sec' }, '★ Saved'));
      for (const i of saved.slice(0, 5)) feed.appendChild(stopCard(tt, i, fix ? distanceMetres(fix, tt.stops[i]!) : null, now));
    }
    if (fix) {
      const near = nearest(tt, fix, 6);
      feed.appendChild(h('h2', { class: 'sec' }, 'Nearby'));
      if (near.length === 0) feed.appendChild(h('section', { class: 'card' }, h('p', null, 'No stops within 1.5 km of you.'), h('p', { class: 'hint' }, 'Search for a stop above.')));
      for (const { index, m } of near) feed.appendChild(stopCard(tt, index, m, now));
    } else {
      feed.appendChild(h('section', { class: 'card hero' },
        h('p', { class: 'big' }, 'See buses near you'),
        h('p', { class: 'hint' }, 'Share your location to see the next scheduled departures at stops around you. It stays on your phone.'),
        h('button', { class: 'btn primary', type: 'button', on: { click: () => void where() } }, 'Show stops near me'),
        note));
    }
    feed.appendChild(h('p', { class: 'hint center' }, scheduleNote(tt)));
  };
  draw();
  const timer = setInterval(draw, 30000);
  onLeave(() => clearInterval(timer));

  wrap.appendChild(h('div', { class: 'floating' }, h('div', { class: 'searchbar' }, h('span', { class: 'mag', 'aria-hidden': 'true' }, icon('search', 20)), input), results));
  return h('div', { class: 'home' }, wrap, h('div', { class: 'sheet' }, h('div', { class: 'grab', 'aria-hidden': 'true' }), feed));
}
