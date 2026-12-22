import { distanceMetres, formatClock, localParts, nextDepartures, nowEpoch, dayLabel, searchRoutes, searchStopIndices, routeLabel } from '../core/index.ts';
import type { LatLon, Timetable } from '../core/types.ts';
import { clear, debounce, h } from './dom.ts';
import { badge, lookups, modesIn, routeHref, stopHref } from './format.ts';
import { MODE_LABEL } from '../core/types.ts';
import { onLeave } from './lifecycle.ts';
import { lastKnownFix, locate } from './place.ts';

function notFound(what: string, href: string): HTMLElement {
  return h('section', { class: 'card error' }, h('p', null, `${what} not found. The schedule may have changed.`), h('a', { class: 'btn', href }, 'Back'));
}

function stopRow(tt: Timetable, idx: number, extra?: string): HTMLElement {
  const s = tt.stops[idx]!;
  return h('li', null, h('a', { href: stopHref(s.id) }, h('span', null, s.name), extra ? h('span', { class: 'hint' }, extra) : null));
}

export function renderStops(tt: Timetable): HTMLElement {
  const list = h('ul', { class: 'list' });
  const note = h('p', { class: 'hint', role: 'status' });
  const input = h('input', { type: 'search', placeholder: 'Search stops', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Search stops' });

  const fill = (items: HTMLElement[], empty: string) => {
    clear(list);
    if (items.length === 0) list.appendChild(h('li', { class: 'empty' }, empty));
    else for (const i of items) list.appendChild(i);
  };
  const search = debounce(() => {
    const text = input.value.trim();
    if (!text) return fill([], 'Type a stop name, or use your location.');
    fill(searchStopIndices(tt, text, 30, lastKnownFix() ?? undefined).map((h_) => stopRow(tt, h_.index)), 'No matching stops');
  }, 250);
  input.addEventListener('input', search);

  const near = h('button', { class: 'chip', type: 'button', on: { click: async () => {
    note.textContent = 'Finding you…';
    const r = await locate();
    if (!r.ok) { note.textContent = r.reason; return; }
    note.textContent = '';
    input.value = '';
    fill(nearest(tt, r.at, 12).map(({ index, m }) => stopRow(tt, index, m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)), 'No stops nearby.');
  } } }, 'Stops near me');

  fill([], 'Type a stop name, or use your location.');
  return h('section', { class: 'card' }, input, h('div', { class: 'row' }, near), note, list);
}

function nearest(tt: Timetable, at: LatLon, n: number): { index: number; m: number }[] {
  const all = tt.stops.map((s, index) => ({ index, m: distanceMetres(at, s) }));
  all.sort((a, b) => a.m - b.m);
  return all.slice(0, n);
}

export function renderStop(tt: Timetable, id: string): HTMLElement {
  const idx = lookups(tt).stops.get(id);
  if (idx === undefined) return notFound('Stop', '#/stops');
  const stop = tt.stops[idx]!;
  const board = h('ul', { class: 'list deps' });
  const stamp = h('p', { class: 'hint' });
  const draw = () => {
    const now = nowEpoch();
    const today = localParts(now).dayNum;
    const deps = nextDepartures(tt, idx, now, 20);
    clear(board);
    if (deps.length === 0) board.appendChild(h('li', { class: 'empty' }, 'No scheduled departures found.'));
    for (const d of deps) {
      const p = localParts(d.departs);
      const mins = Math.round((d.departs - now) / 60);
      board.appendChild(h('li', null, h('div', { class: 'dep' }, badge(tt, d.route), h('span', { class: 'to' }, d.headsign || routeLabel(tt, d.route)),
        h('span', { class: 'at' }, p.dayNum === today ? formatClock(p.sec) : `${dayLabel(p.dayNum, today)} ${formatClock(p.sec)}`,
          mins >= 0 && mins <= 60 ? h('span', { class: 'hint' }, mins <= 0 ? ' now' : ` in ${mins} min`) : null))));
    }
    stamp.textContent = `Scheduled times, not live. Checked at ${formatClock(localParts(now).sec)}.`;
  };
  draw();
  const timer = setInterval(draw, 30000);
  onLeave(() => clearInterval(timer));
  const enc = encodeURIComponent(`s:${stop.id}`);
  return h('div', null,
    h('section', { class: 'card' }, h('h2', null, stop.name),
      h('div', { class: 'row' }, h('a', { class: 'btn', href: `#/?f=${enc}` }, 'Directions from here'), h('a', { class: 'btn', href: `#/?t=${enc}` }, 'Directions to here'))),
    h('section', { class: 'card' }, h('h3', null, 'Next buses'), board, stamp));
}

export function renderRoutes(tt: Timetable): HTMLElement {
  const list = h('ul', { class: 'list' });
  const input = h('input', { type: 'search', placeholder: 'Route number or name', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'Search routes' });
  const modes = modesIn(tt);
  const kind = h('select', { 'aria-label': 'Kind of transport', hidden: modes.length < 2, on: { change: () => fill() } },
    h('option', { value: 'all' }, 'All kinds'), modes.map((m) => h('option', { value: m }, MODE_LABEL[m])));
  const fill = () => {
    clear(list);
    const text = input.value.trim();
    const only = kind.value;
    const ok = (i: number) => only === 'all' || tt.routes[i]!.mode === only;
    const hits = (text ? searchRoutes(tt, text, 400) : tt.routes.map((_, i) => i)).filter(ok).slice(0, 40);
    if (hits.length === 0) list.appendChild(h('li', { class: 'empty' }, 'No matching routes'));
    for (const i of hits) {
      const r = tt.routes[i]!;
      list.appendChild(h('li', null, h('a', { href: routeHref(r.id) }, badge(tt, i), h('span', null, r.long))));
    }
  };
  input.addEventListener('input', debounce(fill, 250));
  fill();
  return h('section', { class: 'card' }, input, h('div', { class: 'row' }, kind), list);
}

export function renderRoute(tt: Timetable, id: string): HTMLElement {
  const ri = lookups(tt).routes.get(id);
  if (ri === undefined) return notFound('Route', '#/routes');
  const r = tt.routes[ri]!;
  const pats = tt.patterns.map((p, i) => ({ p, i })).filter((x) => x.p.route === ri).sort((a, b) => b.p.trips - a.p.trips);
  const bits = pats.map(({ p }) => {
    const first = tt.stops[p.stops[0]!]!, last = tt.stops[p.stops[p.stops.length - 1]!]!;
    return h('details', { class: 'card' },
      h('summary', null, h('div', null, h('strong', null, p.headsign || last.name)), h('div', { class: 'hint' }, `${first.name} → ${last.name} · ${p.stops.length} stops · ${p.trips} trips`)),
      h('ol', { class: 'list' }, Array.from(p.stops, (si) => stopRow(tt, si))));
  });
  return h('div', null, h('section', { class: 'card' }, h('div', { class: 'row' }, badge(tt, ri), h('h2', null, r.long || routeLabel(tt, ri)))), bits.length ? bits : h('section', { class: 'card' }, h('p', null, 'No trips on this route in the schedule.')));
}
