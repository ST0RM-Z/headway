import { CITY } from '@city';
import { icon } from './icons.ts';
import type { LatLon, Timetable } from '../core/types.ts';
import { searchStopIndices } from '../core/index.ts';
import { clear, debounce, h } from './dom.ts';
import { track } from './analytics.ts';
import { nameSpot, searchMore, searchPlaces, type Found } from './geocode.ts';
import { searchBuiltIn } from './places-index.ts';
import { pickOnMap } from './pin.ts';

/** A chosen origin or destination. Stops are saved by id so links survive a schedule update. */
export type Place = { kind: 'stop'; id: string; name: string } | { kind: 'gps'; lat: number; lon: number; name: string };

export function encodePlace(p: Place): string {
  if (p.kind === 'stop') return `s:${p.id}`;
  const base = `g:${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
  return p.name && p.name !== 'My location' ? `${base}|${encodeURIComponent(p.name).slice(0, 80)}` : base;
}

export function decodePlace(tt: Timetable, text: string | null): Place | null {
  if (!text) return null;
  if (text.startsWith('s:')) {
    const id = text.slice(2);
    const s = tt.stops.find((x) => x.id === id);
    return s ? { kind: 'stop', id, name: s.name } : null;
  }
  if (text.startsWith('g:')) {
    const [coords = '', label] = text.slice(2).split('|');
    const [lat, lon] = coords.split(',').map(Number);
    let name = 'My location';
    try { if (label) name = decodeURIComponent(label); } catch { /* keep default */ }
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat!) <= 90 && Math.abs(lon!) <= 180) return { kind: 'gps', lat: lat!, lon: lon!, name };
  }
  return null;
}

export function placeLatLon(tt: Timetable, p: Place): LatLon | null {
  if (p.kind === 'gps') return p;
  return tt.stops.find((s) => s.id === p.id) ?? null;
}

let lastFix: LatLon | null = null;

/** Asks for the location only when called (from a button press). Never throws; resolves null with a reason. */
export function locate(): Promise<{ ok: true; at: LatLon } | { ok: false; reason: string }> {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({ ok: false, reason: 'This device cannot share its location.' });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        lastFix = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        resolve({ ok: true, at: lastFix });
      },
      (err) =>
        resolve({
          ok: false,
          reason: err.code === err.PERMISSION_DENIED ? 'Location is off for this site. You can still type a stop name.' : 'Could not get your location. Try again, or type a stop name.',
        }),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  });
}

export function lastKnownFix(): LatLon | null {
  return lastFix;
}

/** `avoid` takes what the other end of the trip holds, so the same choice is not offered at both ends. */
export type Picker = { el: HTMLElement; get: () => Place | null; set: (p: Place | null) => void; avoid: (other: Place | null) => void };

const isMyLocation = (p: Place | null): boolean => p?.kind === 'gps' && p.name === 'My location';

/** A one-tap choice shown above the box, such as a rider's saved Home. Loaded after the picker is on screen. */
export type Shortcut = { label: string; place: Place };

export function placePicker(tt: Timetable, label: string, initial: Place | null, onChange: () => void, shortcuts?: () => Promise<Shortcut[]>): Picker {
  let value = initial;
  const input = h('input', { type: 'search', placeholder: `${label}: place, address or stop`, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': label, enterKeyHint: 'search' });
  const list = h('ul', { class: 'suggest', role: 'listbox', hidden: true });
  const note = h('p', { class: 'hint', role: 'status' });
  const gps = h('button', { type: 'button', class: 'chip', on: { click: async () => {
    note.textContent = 'Finding you…';
    const r = await locate();
    if (r.ok) { choose({ kind: 'gps', lat: r.at.lat, lon: r.at.lon, name: 'My location' }); note.textContent = ''; }
    else note.textContent = r.reason;
  } } }, 'Use my location');

  const pin = h('button', { type: 'button', class: 'chip', on: { click: async () => {
    const at = await pickOnMap(`${label}: choose on map`);
    if (!at) return;
    const name = (await nameSpot(at)) ?? `Pinned spot (${at.lat.toFixed(4)}, ${at.lon.toFixed(4)})`;
    choose({ kind: 'gps', lat: at.lat, lon: at.lon, name });
  } } }, 'Choose on map');

  function choose(p: Place | null): void {
    value = p;
    input.value = p ? p.name : '';
    list.hidden = true;
    clear(list);
    onChange();
  }

  // Offline results (stops, built-in places) show on every keystroke; only the online lookup waits for a pause in typing.
  let seq = 0;
  const reported = new Set<string>();
  const refresh = (): void => {
    const text = input.value.trim();
    if (value && input.value !== value.name) { value = null; onChange(); } // typing again discards the earlier choice
    clear(list);
    const id = ++seq;
    if (!text) { list.hidden = true; return; }
    const hits = searchStopIndices(tt, text, 4, lastFix ?? undefined);
    if (hits.length === 0) list.appendChild(h('li', { class: 'empty' }, 'No matching stops'));
    for (const { stop } of hits) {
      list.appendChild(h('li', { role: 'option', tabIndex: 0, on: {
        click: () => choose({ kind: 'stop', id: stop.id, name: stop.name }),
        keydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') choose({ kind: 'stop', id: stop.id, name: stop.name }); },
      } }, icon('bus', 16), ' ', stop.name));
    }
    const placeBox = h('li', { class: 'placebox' });
    list.appendChild(placeBox);
    list.hidden = false;
    if (text.length < 3) return;

    const seen = new Set<string>();
    const optsEl = h('div');
    const moreEl = h('div');
    placeBox.append(optsEl, moreEl);
    const live = (): boolean => id === seq && placeBox.isConnected;
    const addOpt = (f: { name: string; detail: string; lat: number; lon: number }): void => {
      const key = `${f.name.toLowerCase()}|${f.lat.toFixed(3)}|${f.lon.toFixed(3)}`;
      if (seen.has(key) || seen.size >= 8) return;
      seen.add(key);
      const pick = (): void => choose({ kind: 'gps', lat: f.lat, lon: f.lon, name: f.name });
      optsEl.appendChild(h('div', { class: 'placeopt', role: 'option', tabIndex: 0, on: { click: pick, keydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') pick(); } } },
        icon('nearby', 16), ' ', h('strong', null, f.name), f.detail ? h('small', null, ` ${f.detail}`) : null));
    };
    const runMore = async (): Promise<void> => {
      if (!navigator.onLine) { moreEl.textContent = 'You are offline. Only built-in places can be searched. Try Choose on map.'; return; }
      moreEl.textContent = 'Searching…';
      const extra = await searchMore(text);
      if (!live()) return;
      clear(placeBox);
      extra.forEach(addOpt);
      placeBox.appendChild(optsEl);
      placeBox.appendChild(h('p', { class: 'hint' }, extra.length ? 'Not the one? Try the area name, or use Choose on map.' : `Nothing found. Try the area or road name (for example “${CITY.exampleArea}”), or use Choose on map.`));
    };
    const renderMore = (): void => {
      clear(moreEl);
      moreEl.appendChild(h('div', { class: 'placeopt', role: 'button', tabIndex: 0, on: { click: () => void runMore(), keydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') void runMore(); } } },
        icon('search', 16), ' ', seen.size ? 'Search more places' : `No places found for “${text}”. Tap to search more`));
    };
    void searchBuiltIn(text, lastFix).then((own) => { if (!live()) return; own.forEach(addOpt); renderMore(); });
    if (navigator.onLine) onlineLookup(text, id, (rows) => {
      if (!live()) return;
      rows.forEach(addOpt);
      renderMore();
      // Nothing anywhere matched: remember what was searched, so the missing place can be added.
      const key = text.toLowerCase();
      if (hits.length === 0 && seen.size === 0 && !reported.has(key)) { reported.add(key); track('search_empty', { q: text }); }
    });
  };
  const onlineLookup = debounce((text: string, id: number, done: (rows: Found[]) => void) => {
    if (id !== seq) return;
    void searchPlaces(text, lastFix).then((rows) => { if (id === seq) done(rows); });
  }, 300);
  input.addEventListener('input', refresh);
  if (value) input.value = value.name;

  const quick = h('div', { class: 'row quick', hidden: true });
  let taken: Place | null = null;
  let offered: { place: Place; button: HTMLElement }[] = [];
  const avoid = (other: Place | null): void => {
    taken = other;
    gps.hidden = isMyLocation(taken);
    for (const o of offered) o.button.hidden = taken !== null && encodePlace(o.place) === encodePlace(taken);
    quick.hidden = offered.every((o) => o.button.hidden);
  };
  if (shortcuts) void shortcuts().then((rows) => {
    offered = rows.map((r) => ({ place: r.place, button: h('button', { type: 'button', class: 'chip', on: { click: () => choose(r.place) } }, icon('nearby', 14), r.label) }));
    quick.append(...offered.map((o) => o.button));
    avoid(taken);
  }).catch(() => undefined);
  const el = h('div', { class: 'picker' }, input, list, h('div', { class: 'row' }, quick, gps, pin), note);
  // Typed text with no tapped suggestion counts as the best match, so Enter never dead-ends.
  const get = (): Place | null => {
    if (value) return value;
    const top = input.value.trim() ? searchStopIndices(tt, input.value.trim(), 1, lastFix ?? undefined)[0] : undefined;
    return top ? { kind: 'stop', id: top.stop.id, name: top.stop.name } : null;
  };
  return { el, get, set: (p) => { value = p; input.value = p?.name ?? ''; onChange(); }, avoid };
}
