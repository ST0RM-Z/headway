import type { Mode } from '../core/types.ts';

/** Headway icon set: 24px grid, 2px round strokes, drawn in currentColor. Built with createElementNS, never innerHTML. */
const NS = 'http://www.w3.org/2000/svg';

type Part = [tag: 'path' | 'circle' | 'rect', attrs: Record<string, string>];
const p = (d: string): Part => ['path', { d }];
const c = (cx: number, cy: number, r: number, fill = false): Part => ['circle', { cx: String(cx), cy: String(cy), r: String(r), ...(fill ? { fill: 'currentColor', stroke: 'none' } : {}) }];
const r = (x: number, y: number, w: number, hh: number, rx: number): Part => ['rect', { x: String(x), y: String(y), width: String(w), height: String(hh), rx: String(rx) }];

export const ICONS = {
  user: [c(12, 8, 3.6), p('M4.5 20.5a7.5 7.5 0 0 1 15 0')],
  nearby: [p('M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z'), c(12, 9.5, 2.5)],
  go: [c(6, 18, 2.5), c(18, 6, 2.5), p('M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5')],
  lines: [p('M12 3l9 5-9 5-9-5 9-5z'), p('M3 12.5l9 5 9-5'), p('M3 17l9 5 9-5')],
  locate: [c(12, 12, 7), c(12, 12, 2.4, true), p('M12 2v3M12 19v3M2 12h3M19 12h3')],
  search: [c(11, 11, 6.5), p('M16 16l4.5 4.5')],
  walk: [c(13, 4.5, 1.8), p('M9 21l2.5-6.5-1.5-3 2-3.5 3 2.5 2.5 1M11.5 14.5l3.5 2 1 4.5')],
  bus: [r(4, 3, 16, 15, 3), p('M4 11h16M6.5 18v2.5M17.5 18v2.5'), c(8, 14.5, 1, true), c(16, 14.5, 1, true)],
  brts: [r(4, 2.5, 16, 12.5, 3), p('M4 9h16'), c(8, 12, 0.9, true), c(16, 12, 0.9, true), p('M3 19h4M10 19h4M17 19h4')],
  metro: [r(2.5, 5, 19, 11, 3), p('M2.5 11h19M8.5 5v6M15.5 5v6'), c(7, 18.5, 1.4), c(17, 18.5, 1.4), p('M2 21.5h20')],
} satisfies Record<string, Part[]>;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 22, cls = 'ico'): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', cls);
  for (const [tag, attrs] of ICONS[name]) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

export const modeIcon = (m: Mode, size = 16): SVGSVGElement => icon(m, size);
