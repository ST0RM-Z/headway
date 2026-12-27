import { CITY } from '@city';
import { REPORTS_KEY, SERVICES } from '../config.ts';
import { gapsCsv, groupMisses, type Gap } from '../core/gaps.ts';
import type { Timetable } from '../core/types.ts';
import { signInWithGoogle, token as accountToken } from './account.ts';
import { startFlow } from './pkce.ts';
import { clear, h } from './dom.ts';

/**
 * The owner's private dashboard at #/admin. Nothing here is secret client-side: the database only answers
 * a signed-in owner (see the admins table and is_admin() in Supabase). Everyone else gets "not allowed".
 */
const KEY = 'headway.admin';
type Session = { token: string; email: string; expires: number };

function readSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? '') as Session;
    return s.expires > Date.now() ? s : null;
  } catch { return null; }
}

function emailOf(token: string): string {
  try { return String((JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { email?: string }).email ?? ''); } catch { return ''; }
}

/** Keeps the owner's session for this tab only, after a successful code exchange (see auth-callback.ts). */
export function storeAdminSession(token: string, expiresIn: number): void {
  try { sessionStorage.setItem(KEY, JSON.stringify({ token, email: emailOf(token), expires: Date.now() + expiresIn * 1000 } satisfies Session)); } catch { /* private mode: sign in again next time */ }
}

/** Emails the owner a sign-in link. It never creates an account: only an existing user can sign in this way. */
export async function sendOwnerLink(email: string): Promise<'sent' | 'failed' | 'offline'> {
  try {
    const challenge = await startFlow('admin');
    const back = encodeURIComponent(`${location.origin}/?next=admin`);
    const r = await fetch(`${SERVICES.reports.url}/auth/v1/otp?redirect_to=${back}`, { method: 'POST', headers: { apikey: REPORTS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim().toLowerCase(), create_user: false, code_challenge: challenge, code_challenge_method: 's256' }) });
    return r.ok ? 'sent' : 'failed';
  } catch { return 'offline'; }
}

const api = (path: string, token: string, body: unknown): Promise<Response> =>
  fetch(`${SERVICES.reports.url}${path}`, { method: 'POST', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const WORDS = {
  crowding: ['Plenty of room', 'Seats left', 'Standing only', 'Packed'],
  ride: ['Smooth', 'Okay', 'Rough'],
  timing: ['On time', 'A bit late', 'Very late'],
  cleanliness: ['Clean', 'Okay', 'Dirty'],
} as const;
const word = (k: keyof typeof WORDS, v: number | null | undefined): string => (v == null ? '·' : WORDS[k][Math.min(WORDS[k].length - 1, Math.max(0, Math.round(v) - 1))]!);

type Overview = {
  total: number; phones: number;
  by_line: { route_id: string; reports: number; phones: number; crowding: number | null; ride: number | null; timing: number | null; cleanliness: number | null; crowded_share: number | null }[];
  by_day: { day: string; reports: number }[];
  recent: { created_at: string; route_id: string; stop_id: string | null; crowding: number | null; ride: number | null; timing: number | null; cleanliness: number | null }[];
};
type BusDay = {
  day: string; stop: string | null;
  by_line: { route_id: string; reports: number; phones: number; crowding: number | null; ride: number | null; timing: number | null; cleanliness: number | null; crowded_share: number | null; opens: number | null; rides: number | null }[];
  by_hour: { hour: number; reports: number }[];
};
type Analytics = {
  visits: number; by_day: { day: string; visits: number }[]; counts: Record<string, number>;
  trips: { found: number; none: number }; empty_searches: { q: string; n: number; visits: number }[];
};

type Usage = {
  today: number; week: number; month: number; new_users: number;
  by_day: { day: string; active: number; new: number }[]; by_hour: { hour: number; n: number }[]; by_weekday: { dow: number; n: number }[];
  funnel: { opened: number; searched: number; planned: number; rode: number };
};
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** Active users, the path from opening to riding, and when people open the app. */
function usage(u: Usage): HTMLElement[] {
  const card = (title: string, ...nodes: Node[]): HTMLElement => h('section', { class: 'card' }, h('h3', null, title), ...nodes);
  const note = (text: string): HTMLElement => h('p', { class: 'hint' }, text);
  const f = u.funnel;
  const share = (n: number): string => (f.opened ? ` (${Math.round((n / f.opened) * 100)}%)` : '');
  return [
    card('Active users', h('div', { class: 'stats' }, stat(u.today, 'today'), stat(u.week, 'this week'), stat(u.month, 'this month'), stat(u.new_users, 'new')),
      note('Phones, counted once per day, week (from Monday) and month. New is for the period chosen above. Phones with Do Not Track on are not counted.')),
    ...(u.by_day.length ? [card('Active users per day', bars(u.by_day.map((d) => ({ label: shortDay(d.day), value: d.active }))))] : []),
    card('From opening to riding', bars([['Opened' + share(f.opened), f.opened], ['Searched a trip' + share(f.searched), f.searched], ['Got a plan' + share(f.planned), f.planned], ['Started the ride' + share(f.rode), f.rode]].map(([label, value]) => ({ label: String(label), value: Number(value) }))),
      note('Visits that reached each step. Rides started without planning a trip are not in the last step.')),
    ...(u.by_hour.length ? [card('Opens by hour (India time)', bars(u.by_hour.map((x) => ({ label: `${String(x.hour).padStart(2, '0')}:00`, value: x.n }))))] : []),
    ...(u.by_weekday.length ? [card('Opens by weekday', bars(u.by_weekday.map((x) => ({ label: WEEKDAYS[x.dow - 1] ?? '', value: x.n }))))] : []),
  ];
}

function bars(rows: { label: string; value: number }[]): HTMLElement {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return h('div', { class: 'bars' }, rows.map((r) => h('div', { class: 'bar' }, h('span', { class: 'bl' }, r.label), h('span', { class: 'bt' }, h('i', { style: `width:${Math.round((r.value / max) * 100)}%` })), h('span', { class: 'bv' }, String(r.value)))));
}
function table(head: string[], rows: string[][]): HTMLElement {
  return h('div', { class: 'tablewrap' }, h('table', null,
    h('thead', null, h('tr', null, head.map((t) => h('th', null, t)))),
    h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));
}
const stat = (n: string | number, label: string): HTMLElement => h('div', { class: 'stat' }, h('strong', null, String(n)), h('span', null, label));
const shortDay = (d: string): string => d.slice(5).replace('-', '/');
/** Today's date in India, as the database counts days. */
const todayIst = (): string => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dash = (n: number | null | undefined): string => (n == null ? '·' : String(n));

/** Grouped misses, with a check on OpenStreetMap and a CSV to work through. */
function missing(gaps: Gap[]): HTMLElement {
  const csv = (): void => {
    const url = URL.createObjectURL(new Blob(['\ufeff' + gapsCsv(gaps)], { type: 'text/csv' }));
    h('a', { href: url, download: `headway-missing-places-${todayIst()}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const osm = (q: string): HTMLElement => h('a', { href: `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${q} ${CITY.name}`)}`, target: '_blank', rel: 'noopener noreferrer' }, q);
  return h('div', null,
    h('div', { class: 'tablewrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Search', 'Times', 'Area', 'Home?'].map((t) => h('th', null, t)))),
      h('tbody', null, gaps.map((g) => h('tr', null, h('td', null, osm(g.q)), h('td', null, String(g.n)), h('td', null, g.area ?? '·'), h('td', null, g.home ? 'yes' : '·')))))),
    h('button', { class: 'btn ghost', type: 'button', on: { click: csv } }, 'Download CSV'));
}

export function renderAdmin(tt: Timetable): HTMLElement {
  const root = h('div', { class: 'admin' });
  let tab: 'riders' | 'usage' | 'buses' = 'riders';
  let days = 30;
  let day = todayIst();
  let stop: string | null = null;
  const lineName = (id: string): string => { const r = tt.routes.find((x) => x.id === id); return r ? r.short || r.long || id : id; };

  const signIn = (note?: string): void => {
    clear(root);
    const email = h('input', { type: 'email', placeholder: 'your email', autocomplete: 'email', 'aria-label': 'Email' });
    const msg = h('p', { class: 'hint', role: 'status' }, note ?? '');
    const send = h('button', { class: 'btn go', type: 'button', on: { click: () => {
      const e = email.value.trim().toLowerCase();
      if (!e.includes('@')) { msg.textContent = 'Enter your email.'; return; }
      send.disabled = true; msg.textContent = 'Sending…';
      void sendOwnerLink(e).then((res) => { msg.textContent = res === 'sent' ? 'Check your email and open the link on this phone.' : res === 'offline' ? 'You seem to be offline.' : 'Could not send the link. Try again in a few minutes.'; send.disabled = false; });
    } } }, 'Email me a sign-in link');
    root.append(h('section', { class: 'card' }, h('h2', null, 'Owner sign-in'), h('p', { class: 'hint' }, 'Only the owner can see rider answers and usage.'),
      h('button', { class: 'btn go', type: 'button', on: { click: () => signInWithGoogle() } }, 'Continue with Google'),
      h('p', { class: 'hint' }, 'Or get a sign-in link by email:'), email, send, msg));
  };

  const dashboard = (s: Session, viaAccount = false): void => {
    clear(root);
    const body = h('div', { class: 'adminbody' });
    const fill = (...nodes: (Node | null)[]): void => body.replaceChildren(...nodes.filter((n): n is Node => n !== null));
    const draw = async (): Promise<void> => {
      body.replaceChildren(h('p', { class: 'hint' }, 'Loading…'));
      try {
        if (tab === 'riders') {
          const r = await api('/rest/v1/rpc/admin_overview', s.token, { p_days: days });
          if (r.status === 401 || r.status === 403) throw new Error('auth');
          if (!r.ok) throw new Error(r.status === 404 ? 'missing' : 'denied');
          const o = (await r.json()) as Overview;
          fill(
            h('div', { class: 'stats' }, stat(o.total, 'answers'), stat(o.phones, 'phones')),
            o.total === 0 ? h('section', { class: 'card' }, h('p', null, 'No rider answers yet in this period.')) : null,
            o.by_line.length ? h('section', { class: 'card' }, h('h3', null, 'By line'),
              table(['Line', 'Answers', 'Space', 'Ride', 'On time', 'Clean', 'Stand'], o.by_line.map((l) => [lineName(l.route_id), `${l.reports} (${l.phones})`, word('crowding', l.crowding), word('ride', l.ride), word('timing', l.timing), word('cleanliness', l.cleanliness), l.crowded_share == null ? '·' : `${Math.round(l.crowded_share * 100)}%`])),
              h('p', { class: 'hint' }, 'Answers (phones). "Stand" is the share of answers saying standing only or packed. Averages are rounded to the nearest answer.')) : null,
            o.by_day.length ? h('section', { class: 'card' }, h('h3', null, 'Answers per day'), bars(o.by_day.map((d) => ({ label: shortDay(d.day), value: d.reports })))) : null,
            o.recent.length ? h('section', { class: 'card' }, h('h3', null, 'Latest answers'), h('ul', { class: 'plain' }, o.recent.map((x) => h('li', null, h('strong', null, lineName(x.route_id)), ` · ${new Date(x.created_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${[x.crowding == null ? '' : word('crowding', x.crowding), x.ride == null ? '' : word('ride', x.ride), x.timing == null ? '' : word('timing', x.timing), x.cleanliness == null ? '' : word('cleanliness', x.cleanliness)].filter(Boolean).join(' / ')}`)))) : null);
        } else if (tab === 'buses') {
          const r = await api('/rest/v1/rpc/admin_bus_day', s.token, { p_day: day, p_stop: stop });
          if (r.status === 401 || r.status === 403) throw new Error('auth');
          if (!r.ok) throw new Error(r.status === 404 ? 'missing' : 'denied');
          const b = (await r.json()) as BusDay;
          const total = b.by_line.reduce((n, l) => n + l.reports, 0);
          fill(
            h('div', { class: 'stats' }, stat(total, 'answers'), stat(b.by_line.length, 'lines')),
            b.by_line.length === 0 ? h('section', { class: 'card' }, h('p', null, stop ? 'No rider answers at this stop on this day.' : 'No activity on this day.')) : h('section', { class: 'card' }, h('h3', null, stop ? 'Lines at this stop' : 'By line'),
              table(['Line', 'Answers', 'Opened', 'Rides', 'Space', 'On time', 'Stand'], b.by_line.map((l) => [lineName(l.route_id), `${l.reports} (${l.phones})`, dash(l.opens), dash(l.rides), word('crowding', l.crowding), word('timing', l.timing), l.crowded_share == null ? '·' : `${Math.round(l.crowded_share * 100)}%`])),
              h('p', { class: 'hint' }, stop ? 'Lines opened and journeys started are not recorded per stop, so they show only for the whole day.' : 'Answers (phones). Opened is how many times the line screen was opened; Rides is how many journeys were started.')),
            b.by_hour.length ? h('section', { class: 'card' }, h('h3', null, 'Answers by hour'), bars(b.by_hour.map((x) => ({ label: `${String(x.hour).padStart(2, '0')}:00`, value: x.reports })))) : null);
        } else {
          const r = await api('/rest/v1/rpc/admin_analytics', s.token, { p_days: days });
          if (r.status === 401 || r.status === 403) throw new Error('auth');
          if (!r.ok) throw new Error('denied');
          const a = (await r.json()) as Analytics;
          // Shown only where the database has it; the rest of the page does not depend on it.
          const ur = await api('/rest/v1/rpc/admin_usage', s.token, { p_days: days });
          const u = ur.ok ? ((await ur.json()) as Usage) : null;
          const c = a.counts;
          const planned = a.trips.found + a.trips.none;
          fill(
            h('div', { class: 'stats' }, stat(a.visits, 'visits'), stat(c.search_empty ?? 0, 'searches found nothing'), stat(planned ? `${Math.round((a.trips.found / planned) * 100)}%` : '·', 'trips found a plan'), stat(c.ride_go ?? 0, 'journeys started')),
            ...(u ? usage(u) : []),
            h('section', { class: 'card' }, h('h3', null, 'Searches that found nothing'),
              a.empty_searches.length === 0 ? h('p', { class: 'hint' }, 'None yet.') : missing(groupMisses(a.empty_searches)),
              h('p', { class: 'hint' }, 'Half-typed and misspelt searches are merged, and house numbers hidden. Area is read from the typed words. Tap a name to check OpenStreetMap, then add it there if it is missing.')),
            a.by_day.length ? h('section', { class: 'card' }, h('h3', null, 'Visits per day'), bars(a.by_day.map((d) => ({ label: shortDay(d.day), value: d.visits })))) : null,
            h('section', { class: 'card' }, h('h3', null, 'Actions'), h('ul', { class: 'plain' }, [['Lines opened', c.line_open], ['Journeys started', c.ride_go], ['Trips planned', c.trip_planned], ['Trips with no plan', c.no_trip]].map(([l, n]) => h('li', null, `${l}: ${n ?? 0}`)))));
        }
      } catch (e) {
        const why = e instanceof Error ? e.message : '';
        if (why === 'auth') { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } signIn(viaAccount ? 'Your sign-in expired. Sign in again.' : 'Your sign-in expired. Send a new link.'); return; }
        body.replaceChildren(h('section', { class: 'card error' }, h('p', null, why === 'denied' ? `${s.email || 'This account'} is not allowed to see this.` : 'Could not load. Check your connection.'), h('button', { class: 'btn', type: 'button', on: { click: () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } if (viaAccount) location.hash = '#/account'; else signIn(); } } }, viaAccount ? 'Back to account' : 'Sign out')));
      }
    };
    // Date and stop live in the header, so typing in them never rebuilds the page. Only the results below change.
    const dayBox = h('input', { type: 'date', value: day, max: todayIst(), 'aria-label': 'Day', on: { change: () => { if (DAY.test(dayBox.value)) { day = dayBox.value; void draw(); } } } });
    const stopBox = h('input', { type: 'text', placeholder: 'All stops', autocomplete: 'off', 'aria-label': 'Stop', list: 'admin-stops', on: { input: () => {
      const text = stopBox.value.trim().toLowerCase();
      if (!text) { stop = null; void draw(); return; }
      const hit = tt.stops.find((x) => x.name.toLowerCase() === text);
      if (hit) { stop = hit.id; void draw(); }
    } } });
    stopBox.value = stop ? (tt.stops.find((x) => x.id === stop)?.name ?? '') : '';
    const busControls = h('div', { class: 'row' }, dayBox, stopBox, h('datalist', { id: 'admin-stops' }, tt.stops.map((x) => h('option', { value: x.name }))));
    const seg = (label: string, on: () => boolean, set: () => void): HTMLElement => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(on()), on: { click: () => { set(); dashboard(s, viaAccount); } } }, label);
    root.append(
      h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', null, 'Dashboard'), h('button', { class: 'btn ghost', type: 'button', on: { click: () => { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } if (viaAccount) location.hash = '#/account'; else signIn(); } } }, viaAccount ? 'Account' : 'Sign out')),
        h('div', { class: 'chips' }, seg('Rider answers', () => tab === 'riders', () => { tab = 'riders'; }), seg('Usage', () => tab === 'usage', () => { tab = 'usage'; }), seg('Buses by day', () => tab === 'buses', () => { tab = 'buses'; })),
        tab === 'buses' ? busControls : h('div', { class: 'chips' }, [7, 30, 90].map((d) => seg(`${d} days`, () => days === d, () => { days = d; })))),
      body);
    void draw();
  };

  // The owner's Google account works here too: the server decides who is allowed (is_admin), not the app.
  const s = readSession();
  if (s) dashboard(s);
  else {
    root.append(h('p', { class: 'boot' }, 'Loading…'));
    void accountToken().then((g) => { clear(root); if (g) dashboard({ token: g.access, email: g.email, expires: g.expires }, true); else signIn(); });
  }
  return root;
}
