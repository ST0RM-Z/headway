import { cumulative, formatClock, localParts, nextDepartures, nowEpoch, pointAlong, scheduledAlong, stopBefore, tripStopTimes } from '../core/index.ts';
import type { Departure, LatLon, Timetable } from '../core/types.ts';
import { clear, h } from './dom.ts';
import { badge, lookups, routeColor, stopHref } from './format.ts';
import { onLeave, type HashRoute } from './lifecycle.ts';
import { track } from './analytics.ts';
import { feedbackCard, fetchSummary, summaryText } from './feedback.ts';
import { createMap } from './map.ts';
import { drawRide, type MapView } from './map.ts';
import { signedIn } from './account.ts';
import { goOpen, goOpensAt } from './go-window.ts';
import { startPoller } from './poller.ts';
import { fetchBus, startSharing, tripKey, type Sharing } from './live.ts';
import { crowdText, fetchCrowding, markAsked, wasAsked } from './crowding.ts';

export const lineHref = (routeId: string, pattern: number, atStopId: string, toStopId?: string): string =>
  `#/line/${encodeURIComponent(routeId)}?p=${pattern}&at=${encodeURIComponent(atStopId)}${toStopId ? `&to=${encodeURIComponent(toStopId)}` : ''}`;
const rideHref = (routeId: string, pattern: number, atStopId: string, toStopId?: string): string =>
  lineHref(routeId, pattern, atStopId, toStopId).replace('#/line/', '#/ride/');

/** What riders call the vehicle on this line. */
const vehicleOf = (tt: Timetable, route: number): string => (tt.routes[route]!.mode === 'metro' ? 'train' : 'bus');
const cap = (w: string): string => w[0]!.toUpperCase() + w.slice(1);

type Trip = { pattern: number; pos: number; board: number; toPos: number; times: number[]; departure: Departure };

function minutes(seconds: number): number {
  return Math.max(0, Math.round(seconds / 60));
}

/** The next bus of this pattern from the boarding stop, with the scheduled time at every stop. */
function findTrip(tt: Timetable, routeId: string, q: URLSearchParams, now: number): Trip | string {
  const lk = lookups(tt);
  const ri = lk.routes.get(routeId);
  const board = lk.stops.get(q.get('at') ?? '');
  const pattern = Number(q.get('p'));
  const p = tt.patterns[pattern];
  if (ri === undefined || board === undefined || !p || p.route !== ri) return 'That line or stop is not in the schedule any more.';
  const sp = tt.stopPatterns[board] ?? new Int32Array();
  let pos = -1;
  for (let i = 0; i < sp.length; i += 2) if (sp[i] === pattern) { pos = sp[i + 1] as number; break; }
  if (pos < 0 || pos >= p.stops.length - 1) return `This ${vehicleOf(tt, p.route)} does not leave from that stop.`;
  const pinned = Number(q.get('d'));
  const from = pinned > now - 3 * 3600 && pinned < now + 86_400 ? Math.min(now, pinned - 60) : now;
  const departure = nextDepartures(tt, board, from, 60).find((d) => d.pattern === pattern && (from === now || d.departs >= pinned));
  if (!departure) return 'No more buses on this line from that stop today.';
  const times = tripStopTimes(tt, pattern, pos, departure.departs, from);
  if (!times) return `Could not work out the times for this ${vehicleOf(tt, p.route)}.`;
  const to = lk.stops.get(q.get('to') ?? '');
  let toPos = -1;
  if (to !== undefined) for (let i = pos + 1; i < p.stops.length; i++) if (p.stops[i] === to) { toPos = i; break; }
  return { pattern, pos, board, toPos, times, departure };
}

function problem(text: string): HTMLElement {
  return h('section', { class: 'card error' }, h('p', null, text), h('a', { class: 'btn', href: '#/' }, 'Back to nearby'));
}

function clockOf(t: number): string {
  return formatClock(localParts(t).sec);
}

/** A line's stops, from where you board. Tap a stop to say where you get off, then Go. */
export function renderLine(tt: Timetable, routeId: string, r: HashRoute): HTMLElement {
  const now = nowEpoch();
  const t = findTrip(tt, routeId, r.q, now);
  if (typeof t === 'string') return problem(t);
  track('line_open', { q: routeId });
  const p = tt.patterns[t.pattern]!;
  const boardStop = tt.stops[t.board]!;
  const last = tt.stops[p.stops[p.stops.length - 1]!]!;
  const mins = minutes(t.departure.departs - now);
  const toId = r.q.get('to') ?? undefined;
  const rows = Array.from(p.stops, (si, i) => ({ si, i })).filter((x) => x.i >= t.pos).map(({ si, i }) => {
    const s = tt.stops[si]!;
    const here = i === t.pos, dest = i === t.toPos, ontrip = t.toPos > 0 ? i < t.toPos : false;
    const next = lineHref(routeId, t.pattern, boardStop.id, dest ? undefined : s.id);
    return h('li', { class: `stoprow${here ? ' here' : ''}${dest ? ' dest' : ''}${ontrip ? ' ontrip' : ''}` },
      h('a', { href: here ? stopHref(s.id) : next },
        h('span', { class: 'dot', 'aria-hidden': 'true' }),
        h('span', { class: 'nm' }, s.name, here ? h('small', null, 'You board here') : dest ? h('small', null, 'You get off here') : null),
        h('span', { class: 'tm' }, clockOf(t.times[i]!))));
  });
  const stopsBetween = t.toPos > 0 ? t.toPos - t.pos : 0;
  return h('div', { class: 'linepage' },
    h('section', { class: 'card' },
      h('div', { class: 'row' }, badge(tt, p.route), h('h2', null, p.headsign || last.name)),
      h('p', { class: 'hint' }, `Next ${vehicleOf(tt, p.route)} from ${boardStop.name}: ${mins <= 0 ? 'now' : `in ${mins} min`} (${clockOf(t.departure.departs)})`),
      crowdLine(tripKey(routeId, t.pattern, t.times[0] as number), tt.routes[p.route]!.mode)),
    h('section', { class: 'card' },
      h('p', { class: 'hint' }, t.toPos > 0 ? `Getting off at ${tt.stops[p.stops[t.toPos]!]!.name}: ${stopsBetween} stop${stopsBetween === 1 ? '' : 's'}, about ${minutes((t.times[t.toPos] as number) - t.departure.departs)} min.` : 'Tap the stop where you want to get off.'),
      h('ol', { class: 'stoplist' }, rows)),
    h('div', { class: 'gobar' }, goOpen(t.departure.departs, now)
      ? h('a', { class: 'btn go', href: rideHref(routeId, t.pattern, boardStop.id, toId && t.toPos > 0 ? toId : undefined) }, 'Go')
      : h('p', { class: 'hint gowait', role: 'status' }, `Go opens at ${clockOf(goOpensAt(t.departure.departs))}, 30 minutes before the ${vehicleOf(tt, p.route)} leaves.`)),
    summaryCard(routeId),
    h('p', { class: 'hint' }, 'Scheduled times, not live.'));
}

function crowdLine(key: string, mode: string): HTMLElement {
  const line = h('p', { class: 'crowd', role: 'status', hidden: true });
  void fetchCrowding([key]).then((all) => { const c = all[key]; if (!c) return; line.textContent = crowdText(c, mode); line.hidden = false; });
  return line;
}

/** Rider-reported summary, filled in when it arrives. Hidden until 5 riders have reported. */
function summaryCard(routeId: string): HTMLElement {
  const box = h('section', { class: 'card', hidden: true });
  void fetchSummary(routeId).then((sm) => {
    if (!sm) return;
    box.replaceChildren(h('strong', null, 'Rider reports'), h('p', null, summaryText(sm)), h('p', { class: 'hint' }, `Reported by ${sm.reports} riders in the last 14 days, not live.`));
    box.hidden = false;
  });
  return box;
}

/** The journey itself: where the bus should be by the schedule, the next stop and when to get off. */
export function renderRide(tt: Timetable, routeId: string, r: HashRoute): HTMLElement {
  const first = findTrip(tt, routeId, r.q, nowEpoch());
  if (typeof first === 'string') return problem(first);
  track('ride_go', { q: routeId });
  // Pin the bus we started with, so the screen keeps following it after it leaves the stop.
  const fixed = first;
  if (!r.q.get('d')) history.replaceState(history.state, '', `${location.hash}&d=${fixed.departure.departs}`);
  const p = tt.patterns[fixed.pattern]!;
  const boardStop = tt.stops[fixed.board]!;
  const body = h('div', { class: 'ridebody' });
  let nudged = false;
  const vh = vehicleOf(tt, p.route);
  const routePts: LatLon[] = Array.from(p.stops, (si) => tt.stops[si]!);
  const cum = cumulative(routePts);
  const key = tripKey(routeId, fixed.pattern, fixed.times[0] as number);
  let feedbackState: 'idle' | 'shown' | 'done' = wasAsked(key) ? 'done' : 'idle';
  const crowdNote = h('p', { class: 'crowd', role: 'status', hidden: true });
  const pollCrowd = async (): Promise<void> => {
    const c = (await fetchCrowding([key]))[key];
    crowdNote.textContent = c ? crowdText(c, tt.routes[p.route]!.mode) : '';
    crowdNote.hidden = !c;
  };
  const mapBox = h('div', { class: 'ridemap' });
  const liveNote = h('p', { class: 'hint', role: 'status' });
  const shareNote = h('p', { class: 'hint' });
  const shareWait = h('p', { class: 'hint', role: 'status' });
  // The map card is built once. Redraws change its text only, so a drag or pinch is never cut off.
  const above = h('div', { class: 'ridepart' });
  const below = h('div', { class: 'ridepart' });
  let view: MapView | null = null;
  let dots: ReturnType<typeof drawRide> | null = null;
  let sharing: Sharing | null = null;
  let left = false;
  let busFix: { progress: number; riders: number; age: number } | null = null;
  const stopSharing = (): void => { sharing?.stop(); sharing = null; };
  const shareBtn = h('button', { class: 'btn ghost', type: 'button' });
  const paintShare = (): void => {
    shareBtn.textContent = sharing ? 'Stop sharing my ride' : `Share my ride to show the ${vh} live`;
    shareNote.textContent = sharing ? '' : signedIn() ? 'Only how far along the route you are is shared, never your location or name. Off by default for each ride.' : 'Sign in on the account page first, so sharing can be kept honest.';
  };
  shareBtn.addEventListener('click', () => {
    if (sharing) { stopSharing(); paintShare(); return; }
    if (!signedIn()) { location.hash = '#/account'; return; }
    sharing = startSharing(key, routePts);
    sharing.onState((st) => { shareNote.textContent = st === 'sharing' ? `Sharing: riders on this ${vh} can see where it is.` : st === 'off-route' ? 'You look off the route, so nothing is shared right now.' : st === 'denied' ? 'Location is blocked for this site, so nothing can be shared.' : 'Waiting for a clear location fix.'; });
    paintShare(); shareNote.textContent = 'Looking for your location…';
  });
  paintShare();
  const mapCard = h('section', { class: 'card ridemapcard' }, mapBox, liveNote, shareBtn, shareNote, shareWait);
  body.append(above, mapCard, below);
  /** The stops in the list, which are the ones the map marks: from boarding to where you get off (or the last stop). */
  const tripStops = Array.from(p.stops, (si) => tt.stops[si]!).slice(fixed.pos, fixed.toPos > 0 ? fixed.toPos + 1 : p.stops.length);
  const showStop = (s: LatLon & { name: string }): void => {
    if (!view) return;
    // Stop any pending widening of the view from pulling the map away again.
    view.map.fire('movestart', { originalEvent: new Event('tap') });
    mapBox.dataset.focus = s.name;
    view.flyTo(s, 15);
    mapBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  void createMap(mapBox, routePts[0]!, 12, true).then((v) => {
    if (!v) { mapBox.remove(); return; }
    if (left) { v.destroy(); return; }
    onLeave(v.destroy);
    view = v;
    dots = drawRide(v, routePts, tripStops, routeColor(tt, p.route));
    mapBox.dataset.stops = String(tripStops.length);
    drawDots();
  });
  const drawDots = (): void => {
    if (!dots) return;
    dots.setScheduled(pointAlong(routePts, scheduledAlong(cum, fixed.times, nowEpoch())));
    dots.setLive(trusted() && busFix ? pointAlong(routePts, busFix.progress) : null);
  };
  /** One rider only counts if the schedule roughly agrees; two or more agreeing riders count on their own. */
  const trusted = (): boolean => !!busFix && (busFix.riders >= 2 || Math.abs(busFix.progress - scheduledAlong(cum, fixed.times, nowEpoch())) <= 800);
  /** True when the server answered (even with nobody sharing), false when it could not be reached. */
  const pollBus = async (): Promise<boolean> => {
    let answered = true;
    void pollCrowd();
    try { busFix = await fetchBus(key); } catch { busFix = null; answered = false; }
    if (left) return answered;
    if (busFix && trusted()) {
      const at = stopBefore(cum, busFix.progress);
      const nx = Math.min(at + 1, p.stops.length - 1);
      liveNote.textContent = `Rider-reported: the ${vh} is between ${tt.stops[p.stops[at]!]!.name} and ${tt.stops[p.stops[nx]!]!.name} (${busFix.riders} rider${busFix.riders === 1 ? '' : 's'}, ${busFix.age} s ago).`;
    } else liveNote.textContent = `No rider is sharing this ${vh} right now, so the dot follows the schedule.`;
    drawDots();
    return answered;
  };
  const poller = startPoller(pollBus, 15000);
  onLeave(() => { left = true; poller.stop(); stopSharing(); });
  window.addEventListener('pagehide', stopSharing);
  onLeave(() => window.removeEventListener('pagehide', stopSharing));
  const slot = h('div', { class: 'feedslot' });
  const draw = () => {
    const now = nowEpoch();
    clear(above);
    clear(below);
    const times = fixed.times;
    const n = p.stops.length;
    let cur = fixed.pos;
    while (cur + 1 < n && (times[cur + 1] as number) <= now) cur++;
    const departed = now >= (times[fixed.pos] as number);
    const dest = fixed.toPos > 0 ? fixed.toPos : -1;
    const arrived = dest > 0 && now >= (times[dest] as number);
    const finished = !arrived && cur >= n - 1;
    if ((arrived || finished) && sharing) { stopSharing(); paintShare(); }
    let headline: string, sub: string;
    if (arrived) {
      headline = `You have reached ${tt.stops[p.stops[dest]!]!.name}`;
      sub = 'Journey complete.';
    } else if (finished) {
      headline = `This ${vh} has reached its last stop`;
      sub = 'Journey complete.';
    } else if (!departed) {
      headline = `${cap(vh)} leaves ${boardStop.name} in ${minutes((times[fixed.pos] as number) - now)} min`;
      sub = `Scheduled ${clockOf(times[fixed.pos] as number)}`;
    } else {
      const nx = Math.min(cur + 1, n - 1);
      headline = `Next stop: ${tt.stops[p.stops[nx]!]!.name}`;
      sub = `Scheduled ${clockOf(times[nx] as number)}, in ${minutes((times[nx] as number) - now)} min`;
    }
    above.appendChild(h('section', { class: 'card ridehead' }, h('div', { class: 'row' }, badge(tt, p.route), h('strong', null, p.headsign || tt.stops[p.stops[n - 1]!]!.name)), h('h2', null, headline), h('p', { class: 'hint' }, sub), crowdNote));
    if (dest > 0 && !arrived) {
      const left = dest - Math.max(cur, fixed.pos);
      if (departed && left === 1) {
        // One stop to go: say it loudly, and buzz once if the phone can.
        above.appendChild(h('section', { class: 'card dropalert', role: 'alert' }, h('strong', null, 'Get ready to get off'), h('p', null, `Next stop is ${tt.stops[p.stops[dest]!]!.name}. Move towards the door.`)));
        if (!nudged) { nudged = true; try { navigator.vibrate?.([300, 150, 300, 150, 600]); } catch { /* not supported */ } }
      }
      above.appendChild(h('section', { class: 'card getoff' }, h('strong', null, `Get off at ${tt.stops[p.stops[dest]!]!.name}`), h('p', null, `${left} stop${left === 1 ? '' : 's'} to go, about ${minutes((times[dest] as number) - now)} min (${clockOf(times[dest] as number)})`)));
    }
    const end = dest > 0 ? dest : n - 1;
    const rows = [];
    for (let i = fixed.pos; i <= end; i++) {
      const passed = departed && i < cur;
      const isNow = departed && i === cur && !arrived && !finished;
      const stop = tt.stops[p.stops[i]!]!;
      rows.push(h('li', { class: `stoprow tappable${passed ? ' passed' : ''}${isNow ? ' now' : ''}${i === dest ? ' dest' : ''}${i < end ? ' ontrip' : ''}`, role: 'button', tabindex: '0', on: { click: () => showStop(stop), keydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') showStop(stop); } } },
        h('span', { class: 'dot', 'aria-hidden': 'true' }), h('span', { class: 'nm' }, tt.stops[p.stops[i]!]!.name, isNow ? h('small', null, `${cap(vh)} should be here`) : null), h('span', { class: 'tm' }, clockOf(times[i] as number))));
    }
    // Sharing is offered only close to departure (and kept for anyone already sharing).
    const shareOpen = !!sharing || goOpen(times[fixed.pos] as number, now);
    shareBtn.hidden = shareNote.hidden = !shareOpen;
    shareWait.hidden = shareOpen;
    shareWait.textContent = `Sharing your ride opens at ${clockOf(goOpensAt(times[fixed.pos] as number))}.`;
    below.appendChild(h('section', { class: 'card' }, h('ol', { class: 'stoplist' }, rows)));
    below.appendChild(h('p', { class: 'hint' }, `Times follow the schedule, not live. The ${vh} may be early or late.`));
    if (departed && feedbackState === 'idle') {
      feedbackState = 'shown';
      slot.appendChild(feedbackCard(routeId, boardStop.id, () => { feedbackState = 'done'; markAsked(key); }, vh, key));
    }
    below.appendChild(slot);
    below.appendChild(h('a', { class: 'btn ghost', href: arrived || finished ? '#/' : lineHref(routeId, fixed.pattern, boardStop.id, r.q.get('to') ?? undefined) }, arrived || finished ? 'Done' : 'End journey'));
  };
  draw();
  const timer = setInterval(draw, 15000);
  onLeave(() => clearInterval(timer));
  return h('div', { class: 'ridepage' }, body);
}
