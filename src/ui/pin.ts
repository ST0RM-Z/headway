import { icon } from './icons.ts';
import type { LatLon } from '../core/types.ts';
import { h } from './dom.ts';
import { CITY_CENTRE, createMap } from './map.ts';
import { lastKnownFix } from './place.ts';

/** Full-screen map with a centre pin; resolves the chosen spot, or null when cancelled or no map. */
export function pickOnMap(title: string): Promise<LatLon | null> {
  return new Promise((resolve) => {
    const mapEl = h('div', { class: 'map pinmap' });
    let destroy: (() => void) | null = null;
    const close = (v: LatLon | null): void => { destroy?.(); overlay.remove(); document.body.classList.remove('noscroll'); resolve(v); };
    let centre: () => LatLon = () => CITY_CENTRE;
    const use = h('button', { type: 'button', class: 'btn primary', disabled: true, on: { click: () => close(centre()) } }, 'Use this spot');
    const overlay = h('div', { class: 'pinpick', role: 'dialog', 'aria-label': title },
      h('div', { class: 'pinbar' }, h('strong', null, title), h('button', { type: 'button', class: 'btn', on: { click: () => close(null) } }, 'Cancel')),
      h('div', { class: 'pinbody' }, mapEl, h('div', { class: 'pincross', 'aria-hidden': 'true' }, icon('nearby', 40, 'ico pinico'))),
      h('div', { class: 'pinfoot' }, h('p', { class: 'hint' }, 'Drag the map so the pin sits on the spot.'), use));
    document.body.classList.add('noscroll');
    document.body.appendChild(overlay);
    const fix = lastKnownFix();
    void createMap(mapEl, fix ?? CITY_CENTRE, fix ? 15 : 12).then((v) => {
      if (!v) { close(null); alert('The map could not load. Search for a place instead.'); return; }
      destroy = v.destroy;
      if (fix) v.showUser(fix);
      centre = () => { const c = v.map.getCenter(); return { lat: c.lat, lon: c.lng }; };
      (use as HTMLButtonElement).disabled = false;
    });
  });
}
