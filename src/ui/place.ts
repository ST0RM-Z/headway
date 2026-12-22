import type { LatLon, Timetable } from '../core/types.ts';
import { searchStopIndices } from '../core/index.ts';
import { clear, debounce, h } from './dom.ts';

/** A chosen origin or destination. Stops are saved by id so links survive a schedule update. */
export type Place = { kind: 'stop'; id: string; name: string } | { kind: 'gps'; lat: number; lon: number; name: string };

export function encodePlace(p: Place): string {
  return p.kind === 'stop' ? `s:${p.id}` : `g:${p.lat.toFixed(5)},${p.lon.toFixed(5)}`;
}

export function decodePlace(tt: Timetable, text: string | null): Place | null {
  if (!text) return null;
  if (text.startsWith('s:')) {
    const id = text.slice(2);
    const s = tt.stops.find((x) => x.id === id);
    return s ? { kind: 'stop', id, name: s.name } : null;
  }
  if (text.startsWith('g:')) {
    const [lat, lon] = text.slice(2).split(',').map(Number);
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat!) <= 90 && Math.abs(lon!) <= 180) return { kind: 'gps', lat: lat!, lon: lon!, name: 'My location' };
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

export type Picker = { el: HTMLElement; get: () => Place | null; set: (p: Place | null) => void };

export function placePicker(tt: Timetable, label: string, initial: Place | null, onChange: () => void): Picker {
  let value = initial;
  const input = h('input', { type: 'search', placeholder: `${label}: stop or area`, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': label, enterKeyHint: 'search' });
  const list = h('ul', { class: 'suggest', role: 'listbox', hidden: true });
  const note = h('p', { class: 'hint', role: 'status' });
  const gps = h('button', { type: 'button', class: 'chip', on: { click: async () => {
    note.textContent = 'Finding you…';
    const r = await locate();
    if (r.ok) { choose({ kind: 'gps', lat: r.at.lat, lon: r.at.lon, name: 'My location' }); note.textContent = ''; }
    else note.textContent = r.reason;
  } } }, 'Use my location');

  function choose(p: Place | null): void {
    value = p;
    input.value = p ? p.name : '';
    list.hidden = true;
    clear(list);
    onChange();
  }

  const refresh = debounce(() => {
    const text = input.value.trim();
    if (value && input.value !== value.name) value = null; // typing again discards the earlier choice
    clear(list);
    if (!text) { list.hidden = true; return; }
    const hits = searchStopIndices(tt, text, 8, lastFix ?? undefined);
    if (hits.length === 0) {
      list.appendChild(h('li', { class: 'empty' }, 'No matching stops'));
    } else {
      for (const { stop } of hits) {
        list.appendChild(h('li', { role: 'option', tabIndex: 0, on: {
          click: () => choose({ kind: 'stop', id: stop.id, name: stop.name }),
          keydown: (e) => { if ((e as KeyboardEvent).key === 'Enter') choose({ kind: 'stop', id: stop.id, name: stop.name }); },
        } }, stop.name));
      }
    }
    list.hidden = false;
  }, 250);
  input.addEventListener('input', refresh);
  if (value) input.value = value.name;

  const el = h('div', { class: 'picker' }, input, list, h('div', { class: 'row' }, gps), note);
  // Typed text with no tapped suggestion counts as the best match, so Enter never dead-ends.
  const get = (): Place | null => {
    if (value) return value;
    const top = input.value.trim() ? searchStopIndices(tt, input.value.trim(), 1, lastFix ?? undefined)[0] : undefined;
    return top ? { kind: 'stop', id: top.stop.id, name: top.stop.name } : null;
  };
  return { el, get, set: (p) => { value = p; input.value = p?.name ?? ''; } };
}
