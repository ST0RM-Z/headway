import { CITY } from '@city';
import type { Timetable } from '../core/types.ts';
import { clear, h } from './dom.ts';
import { placeLatLon, placePicker, type Place } from './place.ts';
import { clearSavedPlace, KINDS, listSavedPlaces, saveSavedPlace, type Kind, type SavedPlace } from './saved-places.ts';

type Who = { access: string; uid: string };

/** The "Saved places" card on the account page: Home, Work and Gym, each set, changed or cleared on its own. */
export function placesCard(tt: Timetable, session: () => Promise<Who | null>): HTMLElement {
  const body = h('div', { class: 'placesbody' });
  const msg = h('p', { class: 'error-text', role: 'alert' });
  let saved: SavedPlace[] = [];
  let editing: Kind | null = null;

  const need = async (): Promise<Who | null> => { const s = await session(); if (!s) msg.textContent = 'Your sign-in expired. Please sign in again.'; return s; };
  const reload = async (): Promise<void> => { const s = await session(); saved = s ? await listSavedPlaces(s) : []; paint(); };

  const choose = async (kind: Kind, label: string, p: Place): Promise<void> => {
    const at = placeLatLon(tt, p);
    const s = await need();
    if (!at || !s) return;
    msg.textContent = '';
    const name = p.name === 'My location' ? `My ${label.toLowerCase()}` : p.name;
    const res = await saveSavedPlace(s, { kind, name, lat: at.lat, lon: at.lon });
    if (res === 'outside') { msg.textContent = `Saved places must be in the ${CITY.coverageArea}.`; return; }
    if (res === 'error') { msg.textContent = 'Could not save. Check your connection and try again.'; return; }
    editing = null;
    await reload();
  };

  function paint(): void {
    clear(body);
    for (const k of KINDS) {
      const mine = saved.find((x) => x.kind === k.id);
      const row = h('div', { class: 'placerow' }, h('strong', null, k.label), h('span', { class: 'hint' }, mine ? mine.name : 'Not set'));
      const actions = h('div', { class: 'row' });
      if (editing === k.id) {
        const picker = placePicker(tt, k.label, null, () => { const p = picker.get(); if (p) void choose(k.id, k.label, p); });
        actions.append(picker.el, h('button', { class: 'btn ghost', type: 'button', on: { click: () => { editing = null; paint(); } } }, 'Cancel'));
      } else {
        actions.append(h('button', { class: 'btn ghost', type: 'button', on: { click: () => { editing = k.id; msg.textContent = ''; paint(); } } }, mine ? `Change ${k.label}` : `Set ${k.label}`));
        if (mine) actions.append(h('button', { class: 'btn ghost danger', type: 'button', on: { click: () => void need().then(async (s) => { if (s && await clearSavedPlace(s, k.id)) await reload(); else if (s) msg.textContent = 'Could not clear. Try again.'; }) } }, `Clear ${k.label}`));
      }
      body.append(row, actions);
    }
  }

  paint();
  void reload();
  return h('section', { class: 'card' }, h('h3', null, 'Saved places'),
    h('p', { class: 'hint' }, 'Only you can see these. They show up as one-tap shortcuts when you plan a trip.'), body, msg);
}
