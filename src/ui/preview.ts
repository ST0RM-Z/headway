import type { Itinerary, LatLon, Timetable } from '../core/types.ts';
import { svg } from './dom.ts';

const W = 320;
const H = 200;
const PAD = 14;

/** Draws the itinerary on a plain SVG (no map tiles): context stops as faint dots, rides as solid lines, walks dashed. */
export function routePreview(tt: Timetable, it: Itinerary, colorFor: (route: number) => string): SVGElement {
  const pts: LatLon[] = [];
  for (const l of it.legs) {
    if (l.kind === 'walk') pts.push(l.from, l.to);
    else for (const s of l.stops) pts.push(tt.stops[s]!);
  }
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'preview', role: 'img', 'aria-label': 'Route sketch, not to scale' });
  if (pts.length === 0) return root;
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const p of pts) {
    minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon); maxLon = Math.max(maxLon, p.lon);
  }
  const k = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));
  const spanX = Math.max((maxLon - minLon) * k, 1e-4);
  const spanY = Math.max(maxLat - minLat, 1e-4);
  const scale = Math.min((W - 2 * PAD) / spanX, (H - 2 * PAD) / spanY);
  const offX = (W - spanX * scale) / 2;
  const offY = (H - spanY * scale) / 2;
  const px = (p: LatLon): [number, number] => [offX + (p.lon - minLon) * k * scale, H - offY - (p.lat - minLat) * scale];
  const fmt = (p: LatLon) => px(p).map((n) => n.toFixed(1)).join(',');

  // context: stops inside the padded box, capped so the drawing stays light
  const padLat = spanY * 0.15, padLon = (maxLon - minLon) * 0.15;
  let drawn = 0;
  for (const s of tt.stops) {
    if (s.lat < minLat - padLat || s.lat > maxLat + padLat || s.lon < minLon - padLon || s.lon > maxLon + padLon) continue;
    if (drawn++ > 400) break;
    const [x, y] = px(s);
    root.appendChild(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 1.3, class: 'ctx' }));
  }
  for (const l of it.legs) {
    if (l.kind === 'walk') {
      root.appendChild(svg('polyline', { points: `${fmt(l.from)} ${fmt(l.to)}`, class: 'walk' }));
    } else {
      root.appendChild(svg('polyline', { points: l.stops.map((s) => fmt(tt.stops[s]!)).join(' '), class: 'ride', stroke: colorFor(l.route) }));
      for (const s of [l.fromStop, l.toStop]) {
        const [x, y] = px(tt.stops[s]!);
        root.appendChild(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 3.5, class: 'stopdot', stroke: colorFor(l.route) }));
      }
    }
  }
  const first = it.legs[0]!, last = it.legs[it.legs.length - 1]!;
  const a = first.kind === 'walk' ? first.from : tt.stops[first.fromStop]!;
  const b = last.kind === 'walk' ? last.to : tt.stops[last.toStop]!;
  for (const [p, cls] of [[a, 'start'], [b, 'end']] as const) {
    const [x, y] = px(p);
    root.appendChild(svg('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 5.5, class: cls }));
  }
  return root;
}
