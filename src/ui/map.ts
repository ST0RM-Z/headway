import type { Map as MLMap, GeoJSONSource } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { Itinerary, LatLon, Timetable } from '../core/types.ts';
import { SERVICES } from '../config.ts';

/** Free vector tiles from OpenFreeMap (no key, usable in production). Attribution is shown on the map. */
const STYLE_URL = SERVICES.mapStyle.url;
export const AHMEDABAD: LatLon = { lat: 23.0225, lon: 72.5714 };

export type MapView = {
  map: MLMap;
  destroy: () => void;
  showUser: (at: LatLon) => void;
  flyTo: (at: LatLon, zoom?: number) => void;
};

const EMPTY = { type: 'FeatureCollection', features: [] } as const;

/** Creates a map in `el`, or resolves null when it cannot (no WebGL, offline first load, library failed). */
export async function createMap(el: HTMLElement, center: LatLon = AHMEDABAD, zoom = 12, interactive = true): Promise<MapView | null> {
  try {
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
      style: STYLE_URL,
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
    map.addSource('user', { type: 'geojson', data: EMPTY as never });
    map.addLayer({ id: 'user-halo', type: 'circle', source: 'user', paint: { 'circle-radius': 16, 'circle-color': '#1a73e8', 'circle-opacity': 0.18 } });
    map.addLayer({ id: 'user-dot', type: 'circle', source: 'user', paint: { 'circle-radius': 6.5, 'circle-color': '#1a73e8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2.5 } });
    return {
      map,
      destroy: () => { try { map.remove(); } catch { /* already gone */ } },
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
      'circle-color': ['case', ['==', ['get', 'hi'], 1], '#e8710a', '#0a7d55'],
      'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
    },
  });
  map.addLayer({
    id: 'stop-names', type: 'symbol', source: 'stops', minzoom: 13.5,
    layout: { 'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Noto Sans Bold'] },
    paint: { 'text-color': '#33443c', 'text-halo-color': '#fff', 'text-halo-width': 1.5 },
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
  map.addLayer({ id: 'trip-casing', type: 'line', source: 'trip', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } });
  map.addLayer({ id: 'trip-walk', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 1]], paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [1, 1.6] } });
  map.addLayer({ id: 'trip-ride', type: 'line', source: 'trip', filter: ['all', ['==', ['geometry-type'], 'LineString'], ['==', ['get', 'walk'], 0]], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
  map.addLayer({ id: 'trip-stops', type: 'circle', source: 'trip', filter: ['==', ['get', 'kind'], 'stop'], paint: { 'circle-radius': 5, 'circle-color': '#fff', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 3 } });
  map.addLayer({ id: 'trip-ends', type: 'circle', source: 'trip', filter: ['any', ['==', ['get', 'kind'], 'start'], ['==', ['get', 'kind'], 'end']], paint: { 'circle-radius': 8, 'circle-color': ['case', ['==', ['get', 'kind'], 'start'], '#2e9e5b', '#d93025'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  fit(view, pts, 36);
}

export function fit(view: MapView, pts: LatLon[], padding = 40): void {
  if (pts.length === 0) return;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of pts) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
  view.map.fitBounds([[w, s], [e, n]], { padding, maxZoom: 16, duration: 0 });
}
