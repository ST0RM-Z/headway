import { CITY } from '@city';
import type { Map as MLMap, GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Itinerary, LatLon, Timetable } from '../core/types.ts';
import { SERVICES } from '../config.ts';
import { isDaylight } from '../core/sun.ts';
import { startEffects } from './map-effects.ts';
import { fetchWeather, SKY_LABEL } from './weather.ts';

/** Free vector tiles from OpenFreeMap (no key, usable in production). Attribution is shown on the map. Day and night use two styles of the same data. */
export const CITY_CENTRE: LatLon = CITY.centre;

export type MapView = {
  map: MLMap;
  /** True when the night style is showing (after sunset, before sunrise). */
  dark: boolean;
  destroy: () => void;
  showUser: (at: LatLon) => void;
  flyTo: (at: LatLon, zoom?: number) => void;
};

const EMPTY = { type: 'FeatureCollection', features: [] } as const;

/** Creates a map in `el`, or resolves null when it cannot (no WebGL, offline first load, library failed). */
export async function createMap(el: HTMLElement, center: LatLon = CITY_CENTRE, zoom = 12, interactive = true, effects = false): Promise<MapView | null> {
  try {
    // A dark map inside a light screen is a harsh block, so it goes dark only after sunset on a phone set to dark mode.
    const night = (): boolean => window.matchMedia('(prefers-color-scheme: dark)').matches && !isDaylight(Date.now(), center.lat, center.lon);
    const dark = night();
    const canvas = document.createElement('canvas');
    if (!(canvas.getContext('webgl2') || canvas.getContext('webgl'))) return null;
    const [ml] = await Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]);
    // The caller builds the element before it is attached; MapLibre needs a laid-out container.
    for (let i = 0; i < 120 && (!el.isConnected || el.clientWidth === 0 || el.clientHeight === 0); i++) {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    }
    if (!el.isConnected || el.clientWidth === 0) return null;
    // Bundled builds lose the worker file MapLibre looks for next to itself, so point it at the emitted asset.
    ml.setWorkerUrl(new URL(workerUrl, location.href).href);
    const map = new ml.Map({
      container: el,
      style: dark ? SERVICES.mapStyleDark.url : SERVICES.mapStyle.url,
      center: [center.lon, center.lat],
      zoom,
      interactive,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 18,
      cooperativeGestures: false,
    });
    map.touchZoomRotate.disableRotation();
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('map timeout')), 15000);
      map.once('load', () => { clearTimeout(t); resolve(); });
      requestAnimationFrame(() => map.resize());
      map.once('error', (e) => { if (!map.loaded()) { clearTimeout(t); reject(e.error ?? new Error('map error')); } });
    });
    if (dark) brightenNight(map);
    map.addSource('user', { type: 'geojson', data: EMPTY as never });
    map.addLayer({ id: 'user-halo', type: 'circle', source: 'user', paint: { 'circle-radius': 16, 'circle-color': '#1a73e8', 'circle-opacity': 0.18 } });
    map.addLayer({ id: 'user-dot', type: 'circle', source: 'user', paint: { 'circle-radius': 6.5, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
    // When the sun rises or sets while the map is open, start the screen again so it picks the other style.
    const themeTimer = setInterval(() => { if (night() !== dark) window.dispatchEvent(new HashChangeEvent('hashchange')); }, 5 * 60 * 1000);
    let stopFx: (() => void) | null = null;
    let chip: HTMLElement | null = null;
    let gone = false;
    if (effects) {
      void fetchWeather(center).then((w) => {
        if (!w || gone || !el.isConnected) return;
        stopFx = startEffects(el, w.sky, dark);
        chip = document.createElement('div');
        chip.className = 'wxchip';
        chip.textContent = `${w.tempC}° ${SKY_LABEL[w.sky]}`;
        (el.parentElement ?? el).appendChild(chip);
      });
    }
    return {
      map,
      dark,
      destroy: () => { gone = true; clearInterval(themeTimer); stopFx?.(); chip?.remove(); try { map.remove(); } catch { /* already gone */ } },
      showUser: (at) => (map.getSource('user') as GeoJSONSource | undefined)?.setData({ type: 'Point', coordinates: [at.lon, at.lat] } as never),
      flyTo: (at, z = 15) => map.flyTo({ center: [at.lon, at.lat], zoom: z, essential: true }),
    };
  } catch (e) {
    console.warn('map unavailable', e);
    return null;
  }
}

/** All stops as tappable dots (shown from zoom 13). `onTap` receives the stop id. */
export function addStops(view: MapView, tt: Timetable, onTap: (id: string) => void, highlightId?: string): void {
  const { map } = view;
  map.addSource('stops', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: tt.stops.map((s) => ({ type: 'Feature', properties: { id: s.id, name: s.name, hi: s.id === highlightId ? 1 : 0 }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) } as never,
  });
  map.addLayer({
    id: 'stops', type: 'circle', source: 'stops', minzoom: 9,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 3, 13, 5.5, 16, 9],
      'circle-color': ['case', ['==', ['get', 'hi'], 1], '#e8710a', view.dark ? '#3d94ff' : '#0a6cf0'],
      'circle-stroke-color': view.dark ? '#1c1c1e' : '#fff', 'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'stop-names', type: 'symbol', source: 'stops', minzoom: 13.5,
    layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Noto Sans Bold'] },
    paint: { 'text-color': view.dark ? '#e5e5ea' : '#3a3a3c', 'text-halo-color': view.dark ? '#1c1c1e' : '#fff', 'text-halo-width': 1.5 },
  });
  map.on('click', 'stops', (e) => {
    const id = e.features?.[0]?.properties?.id;
    if (typeof id === 'string') onTap(id);
  });
  map.on('mouseenter', 'stops', () => { map.getCanvas().style.cursor = 'pointer'; });
  map.on('mouseleave', 'stops', () => { map.getCanvas().style.cursor = ''; });
}

/** Draws one itinerary: coloured lines for rides, dashed grey for walks, and start/end pins. */
export function drawItinerary(view: MapView, tt: Timetable, it: Itinerary, colorFor: (route: number) => string): void {
  const { map } = view;
  const feats: object[] = [];
  const pts: LatLon[] = [];
  for (const l of it.legs) {
    if (l.kind === 'walk') {
      pts.push(l.from, l.to);
      feats.push({ type: 'Feature', properties: { walk: 1, color: '#6b7a73' }, geometry: { type: 'LineString', coordinates: [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]] } });
    } else {
      const line = l.stops.map((s) => tt.stops[s]!);
      pts.push(...line);
      feats.push({ type: 'Feature', properties: { walk: 0, color: colorFor(l.route) }, geometry: { type: 'LineString', coordinates: line.map((p) => [p.lon, p.lat]) } });
      for (const s of [l.fromStop, l.toStop]) {
        const p = tt.stops[s]!;
        feats.push({ type: 'Feature', properties: { kind: 'stop', color: colorFor(l.route) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } });
      }
    }
  }
  const first = it.legs[0]!, last = it.legs[it.legs.length - 1]!;
  const a = first.kind === 'walk' ? first.from : tt.stops[first.fromStop]!;
  const b = last.kind === 'walk' ? last.to : tt.stops[last.toStop]!;
  feats.push({ type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: [a.lon, a.lat] } });
  feats.push({ type: 'Feature', properties: { kind: 'end' }, geometry: { type: 'Point', coordinates: [b.lon, b.lat] } });
  map.addSource('trip', { type: 'geojson', data: { type: 'FeatureCollection', features: feats } as never });
  map.addLayer({ id: 'trip-casing', type: 'line', source: 'trip', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': view.dark ? '#1c1c1e' : '#fff', 'line-width': 8 } });
  map.addLayer({ id: 'trip-walk', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 1]], paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [1, 1.6] } });
  map.addLayer({ id: 'trip-ride', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 0]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
  map.addLayer({ id: 'trip-stops', type: 'circle', source: 'trip', filter: ['==', ['get', 'kind'], 'stop'], paint: { 'circle-radius': 5, 'circle-color': view.dark ? '#1c1c1e' : '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'trip-ends', type: 'circle', source: 'trip', filter: ['any', ['==', ['get', 'kind'], 'start'], ['==', ['get', 'kind'], 'end']], paint: { 'circle-radius': 8, 'circle-color': ['case', ['==', ['get', 'kind'], 'start'], '#2e9e5b', '#d93025'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  fit(view, pts, 36);
}

export function fit(view: MapView, pts: LatLon[], padding = 40): void {
  if (pts.length === 0) return;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of pts) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  view.map.fitBounds([[w, s], [e, n]], { padding, maxZoom: 16, duration: 0 });
}

/** The night style is very dark; lift roads and labels a little so they stay readable on a phone in sunlight or in a bus. */
function brightenNight(map: MLMap): void {
  const set = (id: string, prop: string, value: string): void => { try { if (map.getLayer(id)) map.setPaintProperty(id, prop as 'line-color', value); } catch { /* layer not in this version of the style */ } };
  set('background', 'background-color', '#1a1d21');
  set('highway_minor', 'line-color', '#2c3036');
  set('highway_path', 'line-color', '#4a5058');
  set('highway_major_inner', 'line-color', '#3a3f46');
  set('highway_major_casing', 'line-color', 'rgba(140,146,156,0.7)');
  set('highway_motorway_inner', 'line-color', '#4a5058');
  set('building', 'fill-color', '#23262b');
  set('water', 'fill-color', '#14304f');
  set('waterway', 'line-color', '#14304f');
  for (const id of ['highway_name_other', 'highway_name_motorway']) set(id, 'text-color', '#9aa39e');
  for (const id of ['place_other', 'place_suburb', 'place_village', 'place_town', 'place_city', 'place_city_large']) set(id, 'text-color', '#b6c0bb');
}

/** The rider's part of a line, stop for stop as listed, with a hollow dot for where the schedule puts the bus and a solid one for rider-reported position. */
export function drawRide(view: MapView, route: LatLon[], stops: (LatLon & { name: string })[], color: string): { setScheduled: (at: LatLon | null) => void; setLive: (at: LatLon | null) => void } {
  const { map } = view;
  const lineOf = (pts: LatLon[]) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts.map((p) => [p.lon, p.lat]) } });
  // The whole line stays faintly visible, so a bus still on its way to you is not drawn in empty space.
  map.addSource('ride-rest', { type: 'geojson', data: lineOf(route) as never });
  map.addLayer({ id: 'ride-rest', type: 'line', source: 'ride-rest', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': 3, 'line-opacity': 0.3 } });
  map.addSource('ride-route', { type: 'geojson', data: lineOf(stops) as never });
  map.addLayer({ id: 'ride-casing', type: 'line', source: 'ride-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': view.dark ? '#1c1c1e' : '#fff', 'line-width': 8 } });
  map.addLayer({ id: 'ride-line', type: 'line', source: 'ride-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': 5 } });
  map.addSource('ride-stops', { type: 'geojson', data: { type: 'FeatureCollection', features: stops.map((q) => ({ type: 'Feature', properties: { name: q.name }, geometry: { type: 'Point', coordinates: [q.lon, q.lat] } })) } as never });
  map.addLayer({ id: 'ride-stops', type: 'circle', source: 'ride-stops', paint: { 'circle-radius': 4, 'circle-color': view.dark ? '#1c1c1e' : '#fff', 'circle-stroke-color': color, 'circle-stroke-width': 2 } });
  map.addLayer({
    id: 'ride-names', type: 'symbol', source: 'ride-stops',
    layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 0.9, 'text-optional': true, 'text-font': ['Noto Sans Bold'] },
    paint: { 'text-color': view.dark ? '#e5e5ea' : '#3a3a3c', 'text-halo-color': view.dark ? '#1c1c1e' : '#fff', 'text-halo-width': 1.5 },
  });
  void import('maplibre-gl').then((ml) => { try { map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right'); } catch { /* map already closed */ } });
  for (const id of ['ride-sched', 'ride-live']) map.addSource(id, { type: 'geojson', data: EMPTY as never });
  map.addLayer({ id: 'ride-sched', type: 'circle', source: 'ride-sched', paint: { 'circle-radius': 8, 'circle-color': view.dark ? '#1c1c1e' : '#fff', 'circle-stroke-color': color, 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'ride-live', type: 'circle', source: 'ride-live', paint: { 'circle-radius': 10, 'circle-color': '#e8710a', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  const set = (id: string) => (at: LatLon | null): void => { void (map.getSource(id) as GeoJSONSource | undefined)?.setData((at ? { type: 'Point', coordinates: [at.lon, at.lat] } : EMPTY) as never); };
  fit(view, stops, 36);
  // A bus still on its way can be outside your part of the line: widen the view once to include it,
  // unless the rider has already moved the map.
  let moved = false;
  map.on('movestart', (e) => { if ((e as { originalEvent?: Event }).originalEvent) moved = true; });
  const live = set('ride-live');
  return {
    setScheduled: set('ride-sched'),
    setLive: (at) => {
      live(at);
      if (at && !moved && !map.getBounds().contains([at.lon, at.lat])) { moved = true; fit(view, [...stops, at], 36); }
    },
  };
}
