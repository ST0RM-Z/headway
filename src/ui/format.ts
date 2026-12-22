import { routeLabel } from '../core/index.ts';
import type { Timetable } from '../core/types.ts';
import { h } from './dom.ts';

export function routeColor(tt: Timetable, route: number): string {
  let x = 0;
  for (const c of routeLabel(tt, route)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return `hsl(${x % 360} 55% 38%)`;
}

export function badge(tt: Timetable, route: number): HTMLElement {
  return h('span', { class: 'badge', style: `background:${routeColor(tt, route)}` }, routeLabel(tt, route));
}

const indexCache = new WeakMap<Timetable, { stops: Map<string, number>; routes: Map<string, number> }>();
export function lookups(tt: Timetable) {
  let c = indexCache.get(tt);
  if (!c) {
    c = { stops: new Map(tt.stops.map((s, i) => [s.id, i])), routes: new Map(tt.routes.map((r, i) => [r.id, i])) };
    indexCache.set(tt, c);
  }
  return c;
}

export const stopHref = (id: string) => `#/stop/${encodeURIComponent(id)}`;
export const routeHref = (id: string) => `#/route/${encodeURIComponent(id)}`;
