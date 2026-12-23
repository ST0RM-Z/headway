import { dayNumToYmd, localParts, nowEpoch } from '../core/time.ts';
import type { Timetable } from '../core/types.ts';
import { h } from './dom.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function dateText(dayNum: number): string {
  const [y, m, d] = dayNumToYmd(dayNum).split('-').map(Number);
  return `${d} ${MONTHS[m! - 1]} ${y}`;
}

/** "Schedule updated on …" plus a warning when today is outside the dates the timetable covers. */
export function scheduleBanner(tt: Timetable): HTMLElement {
  const today = localParts(nowEpoch()).dayNum;
  const built = Number.isNaN(Date.parse(tt.builtAt)) ? null : localParts(Date.parse(tt.builtAt) / 1000).dayNum;
  const demo = tt.sources[0]?.name.startsWith('DEMO') ? h('p', { class: 'chipwarn', role: 'status', title: 'Made-up buses and times, not real.' }, 'Demo data') : null;
  const line = h('p', { class: 'fresh', hidden: true }, built === null ? '' : `Schedule updated on ${dateText(built)}.`);
  if (today > tt.serviceEnd) return h('div', null, line, demo, h('p', { class: 'warn', role: 'alert' }, `This schedule ended on ${dateText(tt.serviceEnd)}. Times may be wrong.`));
  if (today < tt.serviceStart) return h('div', null, line, demo, h('p', { class: 'warn', role: 'alert' }, `This schedule starts on ${dateText(tt.serviceStart)}.`));
  return h('div', null, line, demo);
}

/** Footer sentence for screens that show times. */
export function scheduleNote(tt: Timetable): string {
  const built = Number.isNaN(Date.parse(tt.builtAt)) ? null : localParts(Date.parse(tt.builtAt) / 1000).dayNum;
  const demo = tt.sources[0]?.name.startsWith('DEMO') ? ' Demo data: made-up buses and times, not real.' : '';
  return `Scheduled times, not live.${built === null ? '' : ` Schedule updated on ${dateText(built)}.`}${demo}`;
}
