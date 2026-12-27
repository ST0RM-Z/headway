import { icon } from './icons.ts';
import { NoNearbyStopsError, dayLabel, formatClock, formatDuration, isDayCovered, localParts, midnightEpoch, nowEpoch, parseClock, planTrip, dayNumToYmd, ymdToDayNum } from '../core/index.ts';
import type { Itinerary, Leg, Timetable } from '../core/types.ts';
import { h } from './dom.ts';
import { track } from './analytics.ts';
import { badge, modeChips, modesIn, parseModes, routeColor, stopHref } from './format.ts';
import { MODE_LABEL, type Mode } from '../core/types.ts';
import type { HashRoute } from './lifecycle.ts';
import { decodePlace, encodePlace, locate, placeLatLon, placePicker, type Picker, type Shortcut } from './place.ts';
import { signedIn, token } from './account.ts';
import { locationAsked } from './location-ask.ts';
import { KINDS, listSavedPlaces } from './saved-places.ts';
import { routePreview } from './preview.ts';
import { CITY_CENTRE, createMap, drawItinerary } from './map.ts';
import { onLeave } from './lifecycle.ts';

const WALKS = [400, 800, 1500, 2000] as const;
const DEFAULT_WALK = 800;
const walkParam = (v: string | null): number => { const n = Number(v); return (WALKS as readonly number[]).includes(n) ? n : DEFAULT_WALK; };
const walkLabel = (m: number): string => (m >= 1000 ? `${m / 1000} km` : `${m} m`);

export function renderPlan(tt: Timetable, r: HashRoute): HTMLElement {
  const error = h('p', { class: 'error-text', role: 'alert' });
  const go = () => {
    const from = from_.get(), to = to_.get();
    if (!from || !to) { error.textContent = !from ? 'Pick where you are starting from.' : 'Pick where you are going.'; return; }
    const A = placeLatLon(tt, from), B = placeLatLon(tt, to);
    if (A && B && Math.hypot((A.lat - B.lat) * 111000, (A.lon - B.lon) * 102000) < 150) { error.textContent = 'Start and destination are the same place. Pick a different destination.'; return; }
    let at = 'now';
    if (mode.value === 'at') {
      const sec = parseClock(time.value);
      if (!date.value || sec === null) { error.textContent = 'Pick a date and time.'; return; }
      at = String(midnightEpoch(ymdToDayNum(date.value)) + sec);
    }
    if (picked.size === 0) { error.textContent = 'Pick at least one kind of transport.'; return; }
    error.textContent = '';
    const m = picked.size === modesIn(tt).length ? '' : `&m=${[...picked].join(',')}`;
    location.hash = `#/trip?f=${encodeURIComponent(encodePlace(from))}&t=${encodeURIComponent(encodePlace(to))}&at=${at}${m}&w=${walk.value}`;
  };
  const picked = new Set<Mode>(parseModes(tt, r.q.get('m')) ?? modesIn(tt));
  const chips = modeChips(tt, picked, () => { error.textContent = ''; });
  // One request for both boxes, and none at all when nobody is signed in.
  let mine: Promise<Shortcut[]> | null = null;
  const shortcuts = (): Promise<Shortcut[]> => (mine ??= signedIn() ? token().then((s) => (s ? listSavedPlaces(s) : [])).then((rows) => rows.map((p) => ({ label: KINDS.find((k) => k.id === p.kind)!.label, place: { kind: 'gps' as const, lat: p.lat, lon: p.lon, name: p.name } }))) : Promise.resolve([]));
  const changed = (): void => { error.textContent = ''; from_.avoid(to_.get()); to_.avoid(from_.get()); };
  const from_: Picker = placePicker(tt, 'From', decodePlace(tt, r.q.get('f')), () => changed(), shortcuts);
  const to_: Picker = placePicker(tt, 'To', decodePlace(tt, r.q.get('t')), () => changed(), shortcuts);
  changed();
  // Start from where the rider is, unless a From came in the link. A blocked or slow location just leaves the box empty.
  const fromBox = from_.el.querySelector('input');
  let gone = false;
  onLeave(() => { gone = true; });
  if (!from_.get() && locationAsked()) void locate().then((res) => { if (res.ok && !gone && !from_.get() && !fromBox?.value) from_.set({ kind: 'gps', lat: res.at.lat, lon: res.at.lon, name: 'My location' }); });

  const today = dayNumToYmd(localParts(nowEpoch()).dayNum);
  const walk = h('select', { 'aria-label': 'Longest walk to a stop' }, ...WALKS.map((w) => h('option', { value: String(w), selected: w === walkParam(r.q.get('w')) }, `Up to ${walkLabel(w)}`)));
  const mode = h('select', { 'aria-label': 'When', on: { change: () => { when.hidden = mode.value !== 'at'; } } },
    h('option', { value: 'now' }, 'Now'), h('option', { value: 'at' }, 'At a set time'));
  const date = h('input', { type: 'date', value: today, 'aria-label': 'Date' });
  const time = h('input', { type: 'time', value: '09:00', 'aria-label': 'Time' });
  const when = h('div', { class: 'row', hidden: true }, date, time);

  const swap = h('button', { type: 'button', class: 'chip swap', 'aria-label': 'Swap start and destination', on: { click: () => {
    const a = from_.get(), b = to_.get();
    from_.set(b); to_.set(a);
  } } }, '⇅');
  const option = (text: string, select: HTMLElement): HTMLElement => h('div', { class: 'optrow' }, h('span', null, text), select);

  return h('form', { class: 'plan', on: { submit: (e) => { e.preventDefault(); go(); } } },
    h('h2', null, 'Plan a trip'),
    h('div', { class: 'group' }, from_.el, h('div', { class: 'swaprow' }, swap), to_.el),
    h('div', { class: 'group' }, option('Leave', mode), when, option('Walk', walk)),
    chips,
    error,
    h('button', { class: 'btn primary', type: 'submit' }, 'Find trips'),
    h('p', { class: 'hint' }, 'Bus times are from the published schedule. Walking is a straight-line estimate.'),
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
  for (const k of ['f', 't', 'm', 'w']) { const v = r.q.get(k); if (v) keep.set(k, v); }
  const back = h('a', { class: 'btn', href: `#/go?${keep.toString()}` }, 'Change search');
  const atParam = r.q.get('at') ?? 'now';
  const departAt = atParam === 'now' ? nowEpoch() : Number(atParam);
  if (!from || !to || !Number.isFinite(departAt)) {
    return h('section', { class: 'card error' }, h('p', null, 'That search link is not valid or a stop has changed.'), back);
  }
  const a = placeLatLon(tt, from)!, b = placeLatLon(tt, to)!;
  const modes = parseModes(tt, r.q.get('m'));
  const walkM = walkParam(r.q.get('w'));
  const mParam = `${modes ? `&m=${modes.join(',')}` : ''}&w=${walkM}`;
  const today = localParts(nowEpoch()).dayNum;
  const head = h('div', { class: 'card' },
    h('p', { class: 'route-line' }, h('strong', null, from.name), ' → ', h('strong', null, to.name)),
    h('p', { class: 'hint' }, atParam === 'now' ? 'Leaving now' : `Leaving ${when(tt, departAt, today)}`, modes ? ` · ${modes.length ? modes.map((m) => MODE_LABEL[m]).join(', ') : 'walking only'}` : null));

  let list: Itinerary[];
  try {
    list = planTrip(tt, { from: a, to: b, departAt, modes, maxWalk: walkM });
  } catch (e) {
    if (e instanceof NoNearbyStopsError) {
      track('no_trip');
      const side = e.side === 'from' ? 'your start' : 'your destination';
      const bigger = WALKS.filter((w) => w > walkM);
      const widen = bigger.map((w) => {
        const q = new URLSearchParams(r.q); q.set('w', String(w));
        return h('a', { class: 'btn', href: `#/trip?${q.toString()}` }, `Walk up to ${walkLabel(w)}`);
      });
      return h('div', null, head, h('section', { class: 'card error', role: 'alert' }, h('p', null, `No bus stops within ${walkLabel(walkM)} of ${side}.`), h('p', { class: 'hint' }, bigger.length ? 'Allow a longer walk, or try a stop name.' : 'Try a stop name, or somewhere nearer a main road.'), h('div', { class: 'row' }, widen), back));
    }
    console.error(e);
    return h('div', null, head, h('section', { class: 'card error', role: 'alert' }, h('p', null, 'Could not plan this trip.'), back));
  }

  list = [...list].sort((x, y) => x.arrives - y.arrives || x.transfers - y.transfers);
  track(list.length === 0 ? 'no_trip' : 'trip_planned');
  if (list.length === 0) {
    const covered = isDayCovered(tt, localParts(departAt).dayNum);
    return h('div', null, head, h('section', { class: 'card' },
      h('p', null, covered ? 'No trips found for this time.' : 'The schedule does not cover this date.'),
      h('p', { class: 'hint' }, covered ? (modes ? 'Try another time, or allow more kinds of transport.' : 'Try another time. Buses may not run late at night.') : 'Pick a date inside the schedule.'), back));
  }
  const later = list.reduce((m, i) => Math.max(m, i.departs), departAt) + 60;
  const fastest = Math.min(...list.map((i) => i.arrives));
  const nodes = list.map((it, i) => itineraryCard(tt, it, today, i === 0, list.length > 1 && it.arrives === fastest && i === 0));
  return h('div', null, head, nodes,
    h('div', { class: 'row' }, back, h('a', { class: 'btn', href: `#/trip?f=${encodeURIComponent(encodePlace(from))}&t=${encodeURIComponent(encodePlace(to))}&at=${later}${mParam}` }, 'Later trips')),
  );
}

function legLine(tt: Timetable, l: Leg, today: number): HTMLElement {
  if (l.kind === 'walk') {
    const target = l.toStop !== undefined ? tt.stops[l.toStop]!.name : 'your destination';
    return h('li', { class: 'leg walk' }, h('span', { class: 'icon', 'aria-hidden': 'true' }, icon('walk', 20)), h('div', null, `Walk ${formatDuration(l.seconds)} to `, l.toStop !== undefined ? h('a', { href: stopHref(tt.stops[l.toStop]!.id) }, target) : target));
  }
  const from = tt.stops[l.fromStop]!, to = tt.stops[l.toStop]!;
  const n = l.stops.length - 1;
  return h('li', { class: 'leg ride', style: `--ride:${routeColor(tt, l.route)}` }, h('div', { class: 'rail' }), h('div', { class: 'body' },
    h('div', { class: 'row tight' }, badge(tt, l.route), h('span', { class: 'hint' }, `towards ${l.headsign || 'terminus'}`)),
    h('div', { class: 'stop' }, h('strong', null, when(tt, l.departs, today)), ' ', h('a', { href: stopHref(from.id) }, from.name)),
    h('div', { class: 'hint' }, `${n} stop${n === 1 ? '' : 's'} · ${formatDuration(l.arrives - l.departs)}`),
    h('div', { class: 'stop' }, h('strong', null, when(tt, l.arrives, today)), ' ', h('a', { href: stopHref(to.id) }, to.name))));
}

/** A map for one itinerary, created when its card is opened. Falls back to a plain sketch if maps cannot load. */
function tripMap(tt: Timetable, it: Itinerary): { box: HTMLElement; mount: () => void } {
  const box = h('div', { class: 'tripmap' });
  let started = false;
  const mount = () => {
    if (started) return;
    started = true;
    let left = false;
    onLeave(() => { left = true; });
    void createMap(box, CITY_CENTRE, 12).then((v) => {
      if (left) { v?.destroy(); return; }
      if (!v) { box.replaceWith(routePreview(tt, it, (r) => routeColor(tt, r))); return; }
      onLeave(v.destroy);
      drawItinerary(v, tt, it, (r) => routeColor(tt, r));
    });
  };
  return { box, mount };
}

function itineraryCard(tt: Timetable, it: Itinerary, today: number, open: boolean, best: boolean): HTMLElement {
  const rides = it.legs.filter((l) => l.kind === 'ride');
  const walkOnly = rides.length === 0;
  const now = nowEpoch();
  const inMin = Math.round((it.departs - now) / 60);
  const chain: Node[] = [];
  it.legs.forEach((l, i) => {
    if (i > 0) chain.push(h('span', { class: 'sep', 'aria-hidden': 'true' }, '›'));
    chain.push(l.kind === 'walk' ? h('span', { class: 'walkchip' }, icon('walk', 14), ` ${Math.max(1, Math.round(l.seconds / 60))}`) : badge(tt, l.route));
  });
  const summary = h('summary', null,
    h('div', { class: 'top' },
      h('div', null, best ? h('span', { class: 'tag' }, 'Fastest') : null, h('div', { class: 'big' }, formatDuration(it.arrives - it.departs))),
      h('div', { class: 'right' }, h('div', { class: 'leave' }, inMin <= 0 ? 'Leave now' : inMin < 60 ? `Leave in ${inMin} min` : `Leave ${when(tt, it.departs, today)}`),
        h('div', { class: 'hint' }, `${when(tt, it.departs, today)} → ${when(tt, it.arrives, today)}`))),
    h('div', { class: 'chain' }, chain),
    h('div', { class: 'hint' }, walkOnly ? 'Walk only' : it.transfers === 0 ? 'Direct' : `${it.transfers} transfer${it.transfers === 1 ? '' : 's'}`));
  const { box, mount } = tripMap(tt, it);
  const details = h('details', { class: 'card it', open }, summary,
    walkOnly ? null : box, h('ol', { class: 'legs' }, it.legs.map((l) => legLine(tt, l, today))));
  if (walkOnly) box.remove();
  details.addEventListener('toggle', () => { if (details.open && !walkOnly) mount(); });
  if (open && !walkOnly) setTimeout(mount, 30);
  return details;
}
