import { REPORTS_KEY, SERVICES } from '../config.ts';
import { h } from './dom.ts';

/** One multiple-choice question. `value` is what is stored; labels are what riders read. */
export type Question = { key: 'crowding' | 'ride' | 'timing' | 'cleanliness'; ask: string; options: { value: number; label: string }[] };

export const QUESTIONS: Question[] = [
  { key: 'crowding', ask: 'How much space is there?', options: [{ value: 1, label: 'Plenty of room' }, { value: 2, label: 'Seats left' }, { value: 3, label: 'Standing only' }, { value: 4, label: 'Packed' }] },
  { key: 'ride', ask: 'How is the ride?', options: [{ value: 1, label: 'Smooth' }, { value: 2, label: 'Okay' }, { value: 3, label: 'Rough' }] },
  { key: 'timing', ask: 'Was the bus on time?', options: [{ value: 1, label: 'On time' }, { value: 2, label: 'A bit late' }, { value: 3, label: 'Very late' }] },
  { key: 'cleanliness', ask: 'How clean is it?', options: [{ value: 1, label: 'Clean' }, { value: 2, label: 'Okay' }, { value: 3, label: 'Dirty' }] },
];

/** The questions with the timing one worded for the vehicle riders are on ("bus" or "train"). */
export const questionsFor = (vehicle: string): Question[] => QUESTIONS.map((q) => (q.key === 'timing' ? { ...q, ask: `Was the ${vehicle} on time?` } : q));

export type Report = { route_id: string; stop_id?: string; trip_key?: string; answered_at?: string; crowding?: number; ride?: number; timing?: number; cleanliness?: number };

const OUTBOX = 'headway.outbox';
const DEVICE = 'headway.device';
const MAX_QUEUE = 20;

function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? '') as T; } catch { return fallback; }
}
function write(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage full or blocked: the answer is simply not kept */ }
}

/** A random code made on this phone. It only lets the database stop one phone from flooding it. */
function deviceId(): string {
  const have = read<string | null>(DEVICE, null);
  if (have) return have;
  const id = crypto.randomUUID();
  write(DEVICE, id);
  return id;
}

const headers = { apikey: REPORTS_KEY, Authorization: `Bearer ${REPORTS_KEY}`, 'Content-Type': 'application/json' };

/** Sends every queued answer. Network trouble keeps them for later; a refusal from the server drops them. */
export async function flushOutbox(): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const queue = read<Report[]>(OUTBOX, []);
  const keep: Report[] = [];
  for (const rep of queue) {
    try {
      const post = (body: Report) => fetch(`${SERVICES.reports.url}/rest/v1/ride_reports`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ ...body, device_id: deviceId() }) });
      let res = await post(rep);
      // A database that has not had the live-crowding migration refuses the two new columns: send the answer without them.
      if (res.status === 400 && rep.trip_key) { const { trip_key: _t, answered_at: _a, ...old } = rep; res = await post(old); }
      if (!res.ok && res.status >= 500) keep.push(rep);
    } catch {
      keep.push(rep);
    }
  }
  write(OUTBOX, keep);
}

/** Queues an answer and tries to send it straight away. Works offline: it goes when the phone is back online. */
export function submitReport(rep: Report): void {
  const queue = read<Report[]>(OUTBOX, []);
  queue.push(rep);
  write(OUTBOX, queue.slice(-MAX_QUEUE));
  void flushOutbox();
}

export type Summary = { reports: number; crowding_avg: number; ride_avg: number; timing_avg: number; cleanliness_avg: number; crowded_share: number };

/** What riders have said about a line lately. Null until at least 5 different phones have reported, or offline. */
export async function fetchSummary(routeId: string): Promise<Summary | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return null;
  try {
    const res = await fetch(`${SERVICES.reports.url}/rest/v1/rpc/line_summary`, { method: 'POST', headers, body: JSON.stringify({ p_route: routeId }) });
    if (!res.ok) return null;
    const rows = (await res.json()) as Summary[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export function summaryText(s: Summary): string {
  const space = s.crowded_share >= 0.5 ? 'Riders often stand' : s.crowding_avg <= 1.8 ? 'Riders usually find room' : 'Seats are mixed';
  const late = s.timing_avg >= 2.3 ? 'often late' : s.timing_avg >= 1.6 ? 'sometimes late' : 'usually on time';
  return `${space}; ${late}.`;
}

/** "How's your ride?": optional multiple-choice answers, sent anonymously. */
export function feedbackCard(routeId: string, stopId: string, onDone: () => void, vehicle = 'bus', trip?: string): HTMLElement {
  const picked: Partial<Record<Question['key'], number>> = {};
  const card = h('section', { class: 'card feedback' });
  const send = h('button', { class: 'btn', type: 'button', disabled: true, on: { click: () => {
    submitReport({ route_id: routeId, stop_id: stopId, ...(trip ? { trip_key: trip, answered_at: new Date().toISOString() } : {}), ...picked });
    card.replaceChildren(h('p', { class: 'thanks' }, 'Thank you. Your answers help the next rider.'));
    onDone();
  } } }, 'Send');
  card.append(h('h3', null, "How's your ride?"), h('p', { class: 'hint' }, 'Optional and anonymous. Answer any you like.'));
  for (const q of questionsFor(vehicle)) {
    const row = h('div', { class: 'chips', role: 'group', 'aria-label': q.ask });
    for (const o of q.options) {
      const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', on: { click: () => {
        const on = picked[q.key] === o.value;
        if (on) delete picked[q.key]; else picked[q.key] = o.value;
        for (const sib of row.querySelectorAll('button')) sib.setAttribute('aria-pressed', 'false');
        if (!on) b.setAttribute('aria-pressed', 'true');
        send.disabled = Object.keys(picked).length === 0;
      } } }, o.label);
      row.appendChild(b);
    }
    card.append(h('p', { class: 'q' }, q.ask), row);
  }
  card.append(h('div', { class: 'row' }, send, h('button', { class: 'btn ghost', type: 'button', on: { click: () => { card.remove(); onDone(); } } }, 'Not now')), h('p', { class: 'hint' }, h('a', { href: '#/about' }, 'What we collect')));
  return card;
}
