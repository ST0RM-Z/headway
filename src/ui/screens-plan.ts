import { NoNearbyStopsError, WALK_RADIUS_M, dayLabel, formatClock, formatDuration, isDayCovered, localParts, midnightEpoch, nowEpoch, parseClock, planTrip, dayNumToYmd, ymdToDayNum } from '../core/index.ts';
import type { Itinerary, Leg, Timetable } from '../core/types.ts';
import { h } from './dom.ts';
import { badge, modeChips, modesIn, parseModes, routeColor, stopHref } from './format.ts';
import { MODE_LABEL, type Mode } from '../core/types.ts';
import type { HashRoute } from './lifecycle.ts';
import { decodePlace, encodePlace, placeLatLon, placePicker, type Place } from './place.ts';
import { routePreview } from './preview.ts';

export function renderPlan(tt: Timetable, r: HashRoute): HTMLElement {
  const error = h('p', { class: 'error-text', role: 'alert' });
  const go = () => {
    const from = from_.get(), to = to_.get();
    if (!from || !to) { error.textContent = !from ? 'Pick where you are starting from.' : 'Pick where you are going.'; return; }
    let at = 'now';
    if (mode.value === 'at') {
      const sec = parseClock(time.value);
      if (!date.value || sec === null) { error.textContent = 'Pick a date and time.'; return; }
      at = String(midnightEpoch(ymdToDayNum(date.value)) + sec);
    }
    if (picked.size === 0) { error.textContent = 'Pick at least one kind of transport.'; return; }
    error.textContent = '';
    const m = picked.size === modesIn(tt).length ? '' : `&m=${[...picked].join(',')}`;
    location.hash = `#/trip?f=${encodeURIComponent(encodePlace(from))}&t=${encodeURIComponent(encodePlace(to))}&at=${at}${m}`;
  };
  const picked = new Set<Mode>(parseModes(tt, r.q.get('m')) ?? modesIn(tt));
  const chips = modeChips(tt, picked, () => { error.textContent = ''; });
  const from_ = placePicker(tt, 'From', decodePlace(tt, r.q.get('f')), () => { error.textContent = ''; });
  const to_ = placePicker(tt, 'To', decodePlace(tt, r.q.get('t')), () => { error.textContent = ''; });

  const today = dayNumToYmd(localParts(nowEpoch()).dayNum);
  const mode = h('select', { 'aria-label': 'When', on: { change: () => { when.hidden = mode.value !== 'at'; } } },
    h('option', { value: 'now' }, 'Leave now'), h('option', { value: 'at' }, 'Leave at…'));
  const date = h('input', { type: 'date', value: today, 'aria-label': 'Date' });
  const time = h('input', { type: 'time', value: '09:00', 'aria-label': 'Time' });
  const when = h('div', { class: 'row', hidden: true }, date, time);

  const swap = h('button', { type: 'button', class: 'chip', 'aria-label': 'Swap start and destination', on: { click: () => {
    const a = from_.get(), b = to_.get();
    from_.set(b); to_.set(a);
  } } }, '⇅ Swap');

  return h('form', { class: 'card', on: { submit: (e) => { e.preventDefault(); go(); } } },
    from_.el, h('div', { class: 'row end' }, swap), to_.el,
    h('div', { class: 'row' }, mode), when, chips,
    error,
    h('button', { class: 'btn primary', type: 'submit' }, 'Find trips'),
    h('p', { class: 'hint' }, `Bus times are from the published schedule. Walking is limited to about ${WALK_RADIUS_M} m to a stop.`),
  );
}

function when(tt: Timetable, epoch: number, today: number): string {
  const p = localParts(epoch);
  return p.dayNum === today ? formatClock(p.sec) : `${dayLabel(p.dayNum, today)} ${formatClock(p.sec)}`;
}

export function renderResults(tt: Timetable, r: HashRoute): HTMLElement {
  const from = decodePlace(tt, r.q.get('f')), to = decodePlace(tt, r.q.get('t'));
  // "Change search" returns to the form with the same places and transport choices filled in.
  const keep = new URLSearchParams();
  for (const k of ['f', 't', 'm']) { const v = r.q.get(k); if (v) keep.set(k, v); }
  const back = h('a', { class: 'btn', href: `#/?${keep.toString()}` }, 'Change search');
  const atParam = r.q.get('at') ?? 'now';
  const departAt = atParam === 'now' ? nowEpoch() : Number(atParam);
  if (!from || !to || !Number.isFinite(departAt)) {
    return h('section', { class: 'card error' }, h('p', null, 'That search link is not valid or a stop has changed.'), back);
  }
  const a = placeLatLon(tt, from)!, b = placeLatLon(tt, to)!;
  const modes = parseModes(tt, r.q.get('m'));
  const mParam = modes ? `&m=${modes.join(',')}` : '';
  const today = localParts(nowEpoch()).dayNum;
  const head = h('div', { class: 'card' },
    h('p', { class: 'route-line' }, h('strong', null, from.name), ' → ', h('strong', null, to.name)),
    h('p', { class: 'hint' }, atParam === 'now' ? 'Leaving now' : `Leaving ${when(tt, departAt, today)}`, modes ? ` · ${modes.length ? modes.map((m) => MODE_LABEL[m]).join(', ') : 'walking only'}` : null));

  let list: Itinerary[];
  try {
    list = planTrip(tt, { from: a, to: b, departAt, modes });
  } catch (e) {
    if (e instanceof NoNearbyStopsError) {
      const side = e.side === 'from' ? 'your start' : 'your destination';
      return h('div', null, head, h('section', { class: 'card error', role: 'alert' }, h('p', null, `No bus stops within ${WALK_RADIUS_M} m of ${side}.`), h('p', { class: 'hint' }, 'Try a stop name instead, or somewhere nearer a main road.'), back));
    }
    console.error(e);
    return h('div', null, head, h('section', { class: 'card error', role: 'alert' }, h('p', null, 'Could not plan this trip.'), back));
  }

  list = [...list].sort((x, y) => x.arrives - y.arrives || x.transfers - y.transfers);
  if (list.length === 0) {
    const covered = isDayCovered(tt, localParts(departAt).dayNum);
    return h('div', null, head, h('section', { class: 'card' },
      h('p', null, covered ? 'No trips found for this time.' : 'The schedule does not cover this date.'),
      h('p', { class: 'hint' }, covered ? (modes ? 'Try another time, or allow more kinds of transport.' : 'Try another time. Buses may not run late at night.') : 'Pick a date inside the schedule.'), back));
  }
  const later = list.reduce((m, i) => Math.max(m, i.departs), departAt) + 60;
  const nodes = list.map((it, i) => itineraryCard(tt, it, today, i === 0));
  return h('div', null, head, nodes,
    h('div', { class: 'row' }, back, h('a', { class: 'btn', href: `#/trip?f=${encodeURIComponent(encodePlace(from))}&t=${encodeURIComponent(encodePlace(to))}&at=${later}${mParam}` }, 'Later trips')),
  );
}

function legLine(tt: Timetable, l: Leg, today: number): HTMLElement {
  if (l.kind === 'walk') {
    const target = l.toStop !== undefined ? tt.stops[l.toStop]!.name : 'your destination';
    return h('li', { class: 'leg walk' }, h('span', { class: 'icon' }, '🚶'), h('div', null, `Walk ${formatDuration(l.seconds)} to `, l.toStop !== undefined ? h('a', { href: stopHref(tt.stops[l.toStop]!.id) }, target) : target));
  }
  const from = tt.stops[l.fromStop]!, to = tt.stops[l.toStop]!;
  const n = l.stops.length - 1;
  return h('li', { class: 'leg ride' }, badge(tt, l.route), h('div', null,
    h('div', null, `${when(tt, l.departs, today)} · board at `, h('a', { href: stopHref(from.id) }, from.name)),
    h('div', { class: 'hint' }, `towards ${l.headsign || 'terminus'} · ${n} stop${n === 1 ? '' : 's'}`),
    h('div', null, `${when(tt, l.arrives, today)} · get off at `, h('a', { href: stopHref(to.id) }, to.name))));
}

function itineraryCard(tt: Timetable, it: Itinerary, today: number, open: boolean): HTMLElement {
  const rides = it.legs.filter((l) => l.kind === 'ride');
  const walkOnly = rides.length === 0;
  const summary = h('summary', null,
    h('div', { class: 'times' }, `${when(tt, it.departs, today)} → ${when(tt, it.arrives, today)}`, h('span', { class: 'dur' }, formatDuration(it.arrives - it.departs))),
    h('div', { class: 'chips' }, walkOnly ? h('span', { class: 'hint' }, 'Walk only') : rides.map((l) => (l.kind === 'ride' ? badge(tt, l.route) : null)),
      !walkOnly ? h('span', { class: 'hint' }, it.transfers === 0 ? 'Direct' : `${it.transfers} transfer${it.transfers === 1 ? '' : 's'}`) : null));
  const details = h('details', { class: 'card it', open }, summary,
    h('ol', { class: 'legs' }, it.legs.map((l) => legLine(tt, l, today))),
    routePreview(tt, it, (route) => routeColor(tt, route)),
    h('p', { class: 'hint' }, 'Sketch is not to scale.'));
  return details;
}
