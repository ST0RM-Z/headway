import { distanceMetres, formatClock, localParts, nextDepartures, nowEpoch, dayLabel, searchRoutes, searchStopIndices, routeLabel, tripStopTimes } from '../core/index.ts';
import { crowdText, fetchCrowding, type Crowd } from './crowding.ts';
import { tripKey } from './live.ts';
import type { LatLon, Timetable } from '../core/types.ts';
import { clear, debounce, h } from './dom.ts';
import { addStops, createMap, fit } from './map.ts';
import { isSaved, toggleSaved } from './saved.ts';
import { badge, lookups, modesIn, routeHref, stopHref } from './format.ts';
import { MODE_LABEL } from '../core/types.ts';
import { onLeave } from './lifecycle.ts';
import { lineHref } from './screens-ride.ts';

function notFound(what: string, href: string): HTMLElement {
  return h('section', { class: 'card error' }, h('p', null, `${what} not found. The schedule may have changed.`), h('a', { class: 'btn', href }, 'Back'));
}

function stopRow(tt: Timetable, idx: number): HTMLElement {
  const s = tt.stops[idx]!;
  return h('li', null, h('a', { href: stopHref(s.id) }, h('span', null, s.name)));
}

export function renderStop(tt: Timetable, id: string): HTMLElement {
  const idx = lookups(tt).stops.get(id);
  if (idx === undefined) return notFound('Stop', '#/stops');
  const stop = tt.stops[idx]!;
  const board = h('ul', { class: 'list deps' });
  const stamp = h('p', { class: 'hint' });
  // Kept between redraws, so a status does not blink out while it is being fetched again.
  let crowds: Record<string, Crowd> = {};
  const draw = () => {
    const now = nowEpoch();
    const today = localParts(now).dayNum;
    const deps = nextDepartures(tt, idx, now, 20);
    clear(board);
    const lines = new Map<string, { el: HTMLElement; mode: string }>();
    if (deps.length === 0) board.appendChild(h('li', { class: 'empty' }, 'No scheduled departures found.'));
    for (const d of deps) {
      const p = localParts(d.departs);
      const mins = Math.round((d.departs - now) / 60);
      // Riders already on an approaching bus or train may have said how full it is.
      const sp = tt.stopPatterns[idx] ?? new Int32Array();
      let pos = -1;
      for (let i = 0; i < sp.length; i += 2) if (sp[i] === d.pattern) { pos = sp[i + 1] as number; break; }
      const times = pos >= 0 && lines.size < 10 && mins <= 60 ? tripStopTimes(tt, d.pattern, pos, d.departs, now) : null;
      const crowd = h('span', { class: 'hint crowd', hidden: true });
      if (times) lines.set(tripKey(tt.routes[d.route]!.id, d.pattern, times[0] as number), { el: crowd, mode: tt.routes[d.route]!.mode });
      board.appendChild(h('li', null, h('a', { class: 'dep', href: lineHref(tt.routes[d.route]!.id, d.pattern, stop.id) }, badge(tt, d.route), h('span', { class: 'to' }, d.headsign || routeLabel(tt, d.route)),
        h('span', { class: 'at' }, p.dayNum === today ? formatClock(p.sec) : `${dayLabel(p.dayNum, today)} ${formatClock(p.sec)}`,
          mins >= 0 && mins <= 60 ? h('span', { class: 'hint' }, mins <= 0 ? ' now' : ` in ${mins} min`) : null)), crowd));
    }
    const show = (): void => {
      for (const [k, v] of lines) { const c = crowds[k]; v.el.textContent = c ? crowdText(c, v.mode) : ''; v.el.hidden = !c; }
    };
    show();
    void fetchCrowding([...lines.keys()]).then((all) => { crowds = all; show(); });
    stamp.textContent = `Scheduled times, not live. Checked at ${formatClock(localParts(now).sec)}.`;
  };
  draw();
  const timer = setInterval(draw, 30000);
  onLeave(() => clearInterval(timer));
  const enc = encodeURIComponent(`s:${stop.id}`);
  const mapEl = h('div', { class: 'stopmap' });
  let left = false;
  onLeave(() => { left = true; });
  void createMap(mapEl, stop, 15.5).then((v) => {
    if (!v) { mapEl.remove(); return; }
    if (left) { v.destroy(); return; }
    onLeave(v.destroy);
    addStops(v, tt, (id) => { location.hash = stopHref(id).slice(1); }, stop.id);
    fit(v, [stop], 0);
  });
  const star = h('button', { class: 'star', type: 'button', 'aria-pressed': isSaved(stop.id), 'aria-label': 'Save this stop', on: { click: () => {
    const on = toggleSaved(stop.id);
    star.setAttribute('aria-pressed', String(on));
    star.textContent = on ? '★ Saved' : '☆ Save';
  } } }, isSaved(stop.id) ? '★ Saved' : '☆ Save');
  return h('div', null, mapEl,
    h('section', { class: 'card pull' }, h('div', { class: 'row between' }, h('h2', null, stop.name), star),
      h('div', { class: 'row pair' }, h('a', { class: 'btn', href: `#/go?f=${enc}` }, 'Directions from here'), h('a', { class: 'btn', href: `#/go?t=${enc}` }, 'Directions to here'))),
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
