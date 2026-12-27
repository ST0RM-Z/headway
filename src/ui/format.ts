import { routeLabel } from '../core/index.ts';
import { MODES, MODE_LABEL, type Mode, type Timetable } from '../core/types.ts';
import { h } from './dom.ts';
import { modeIcon } from './icons.ts';


/** Kinds of service this timetable actually has, in a fixed order. */
export function modesIn(tt: Timetable): Mode[] {
  return MODES.filter((m) => tt.routes.some((r) => r.mode === m));
}

/** Saturated colours that all keep white badge text readable (at least 4.5:1). */
const BUS_COLORS = ['#c2410c', '#7c3aed', '#047857', '#0369a1', '#a21caf', '#b45309', '#4f46e5', '#0f766e', '#be185d'];

export function routeColor(tt: Timetable, route: number): string {
  const mode = tt.routes[route]!.mode;
  if (mode === 'metro') return '#1d4ed8';
  if (mode === 'brts') return '#e11d48';
  let x = 0;
  for (const c of routeLabel(tt, route)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return BUS_COLORS[x % BUS_COLORS.length]!;
}

export function badge(tt: Timetable, route: number): HTMLElement {
  const mode = tt.routes[route]!.mode;
  return h('span', { class: 'badge', title: MODE_LABEL[mode], style: `background-color:${routeColor(tt, route)}` }, modeIcon(mode, 15), ' ', routeLabel(tt, route), h('span', { class: 'sr' }, ` (${MODE_LABEL[mode]})`));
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

/** Mode chips: toggle buttons that read as checkboxes to screen readers. */
export function modeChips(tt: Timetable, selected: Set<Mode>, onChange: () => void): HTMLElement | null {
  const present = modesIn(tt);
  if (present.length < 2) return null;
  return h('div', { class: 'row modes', role: 'group', 'aria-label': 'Kinds of transport' }, present.map((m) => {
    const box = h('input', { type: 'checkbox', checked: selected.has(m), on: { change: () => { box.checked ? selected.add(m) : selected.delete(m); onChange(); } } });
    return h('label', { class: 'chip mode' }, box, modeIcon(m, 18), ` ${MODE_LABEL[m]}`);
  }));
}

/** Parses the `m` query value; null means all modes the timetable has. */
export function parseModes(tt: Timetable, text: string | null): Mode[] | undefined {
  if (!text) return undefined;
  const present = modesIn(tt);
  const picked = text.split(',').filter((x): x is Mode => (present as string[]).includes(x));
  return picked.length === present.length ? undefined : picked;
}

export const stopHref = (id: string) => `#/stop/${encodeURIComponent(id)}`;
export const routeHref = (id: string) => `#/route/${encodeURIComponent(id)}`;
