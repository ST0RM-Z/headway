import { icon, type IconName } from './ui/icons.ts';
import './styles.css';
import { registerSW } from 'virtual:pwa-register';
import { askLocationOnce } from './ui/location-ask.ts';
import { loadTimetable, DataMissingError } from './data.ts';
import type { Timetable } from './core/types.ts';
import { clear, h } from './ui/dom.ts';
import { renderPlan, renderResults } from './ui/screens-plan.ts';
import { renderStop, renderRoute, renderRoutes } from './ui/screens-browse.ts';
import { renderHome } from './ui/screens-home.ts';
import { flushOutbox } from './ui/feedback.ts';
import { countVisit, track } from './ui/analytics.ts';
import { renderAdmin } from './ui/admin.ts';
import { headerIcon, renderAccount, signedIn, syncHeaderAvatar } from './ui/account.ts';
import { captureAuthSession } from './ui/auth-callback.ts';
import { renderAbout } from './ui/screens-about.ts';
import { renderLine, renderRide } from './ui/screens-ride.ts';
import { warmPlaces } from './ui/places-index.ts';
import { APP_ENV, IS_PROD } from './env.ts';
import { startTheme } from './ui/theme.ts';
import { scheduleBanner } from './ui/banner.ts';
import { runCleanup, type HashRoute } from './ui/lifecycle.ts';

const app = document.getElementById('app')!;
let tt: Timetable | null = null;

function parseHash(): HashRoute {
  const raw = location.hash.replace(/^#\/?/, '');
  const [p = '', qs = ''] = raw.split('?');
  return { path: p.split('/').filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(qs) };
}

const TABS: [string, string, string, IconName][] = [
  ['home', 'Nearby', '#/', 'nearby'],
  ['plan', 'Go', '#/go', 'go'],
  ['routes', 'Lines', '#/routes', 'lines'],
];

function shell(active: string, body: Node): HTMLElement {
  return h('div', { class: 'shell' },
    h('header', { class: 'top' }, h('h1', null, h('img', { class: 'logo', src: '/favicon.svg', alt: '', width: '28', height: '28' }), 'headway', IS_PROD ? null : h('span', { class: 'envchip', title: `This is the ${APP_ENV} environment, not the live app.` }, APP_ENV.toUpperCase())), h('div', { class: 'topr' }, h('a', { class: 'acctlink', href: '#/account', 'aria-label': 'Account' }, headerIcon()), tt ? scheduleBanner(tt) : null)),
    h('p', { class: 'offnote', role: 'status' }, 'You are offline. Trips, stops and built-in places still work.'),
    h('main', { id: 'main' }, body),
    h('p', { class: 'foot' }, h('a', { href: '#/about' }, 'About Headway')),
    h('nav', { class: 'tabs', 'aria-label': 'Sections' },
      TABS.map(([id, label, href, ic]) => h('a', { href, class: id === active ? 'on' : '', 'aria-current': id === active ? 'page' : null }, h('span', { class: 'ti' }, icon(ic, 24)), label))),
  );
}

let shownHash: string | null = null;
function show(el: HTMLElement): void {
  // Fade only when the rider moved to another screen, not when the same one redraws.
  if (location.hash !== shownHash) el.querySelector('main')?.classList.add('enter');
  shownHash = location.hash;
  clear(app);
  app.appendChild(el);
  window.scrollTo(0, 0);
}

function render(): void {
  runCleanup();
  if (!tt) return;
  const r = parseHash();
  try {
    const [a, b] = r.path;
    if (!a || a === 'stops') show(shell('home', renderHome(tt)));
    else if (a === 'go') show(shell('plan', renderPlan(tt, r)));
    else if (a === 'trip') show(shell('plan', renderResults(tt, r)));
    else if (a === 'stop' && b) show(shell('home', renderStop(tt, b)));
    else if (a === 'account') show(shell('', renderAccount(tt)));
    else if (a === 'admin') show(shell('', renderAdmin(tt)));
    else if (a === 'about') show(shell('', renderAbout()));
    else if (a === 'routes') show(shell('routes', renderRoutes(tt)));
    else if (a === 'line' && b) show(shell('home', renderLine(tt, b, r)));
    else if (a === 'ride' && b) show(shell('home', renderRide(tt, b, r)));
    else if (a === 'route' && b) show(shell('routes', renderRoute(tt, b)));
    else show(shell('plan', notFound()));
  } catch (e) {
    console.error(e);
    show(shell('plan', errorCard('Something went wrong showing this screen.', () => { location.hash = '#/'; render(); })));
  }
}

function notFound(): Node {
  return h('section', { class: 'card' }, h('p', null, 'That page does not exist.'), h('a', { class: 'btn', href: '#/' }, 'Plan a trip'));
}

function errorCard(msg: string, retry: () => void): HTMLElement {
  return h('section', { class: 'card error', role: 'alert' }, h('p', null, msg), h('button', { class: 'btn', type: 'button', on: { click: retry } }, 'Try again'));
}

function toast(text: string, action?: { label: string; run: () => void }): void {
  const t = h('div', { class: 'toast', role: 'status' }, h('span', null, text),
    action ? h('button', { type: 'button', on: { click: () => { action.run(); t.remove(); } } }, action.label) : null,
    h('button', { type: 'button', 'aria-label': 'Dismiss', on: { click: () => t.remove() } }, '×'));
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 8000);
}

let installEvent: (Event & { prompt: () => Promise<void> }) | null = null;
startTheme();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e as typeof installEvent;
  toast('Install this app for quick, offline use.', { label: 'Install', run: () => void installEvent?.prompt() });
});

async function boot(): Promise<void> {
  await captureAuthSession(); // coming back from Google, or from the owner's sign-in email
  if (signedIn()) void syncHeaderAvatar();
  show(h('p', { class: 'boot' }, 'Loading schedule…'));
  try {
    tt = await loadTimetable();
  } catch (e) {
    const msg = e instanceof DataMissingError
      ? 'This build has no timetable data yet. The maintainer needs to build it first (see the README).'
      : e instanceof Error ? e.message : 'Could not load the schedule.';
    show(h('div', { class: 'shell' }, h('main', null, errorCard(msg, () => void boot()))));
    return;
  }
  render();
  track('app_open');
  countVisit();
  void askLocationOnce();
  // Save the place list for offline search once the app is up and idle.
  if (navigator.onLine) { setTimeout(warmPlaces, 2500); setTimeout(() => void flushOutbox(), 4000); }
}

const syncOnline = (): void => { document.documentElement.classList.toggle('is-offline', !navigator.onLine); };
window.addEventListener('online', () => { syncOnline(); countVisit(); void flushOutbox(); });
window.addEventListener('offline', syncOnline);
syncOnline();
window.addEventListener('hashchange', render);
window.addEventListener('error', () => toast('Something went wrong. Reload if it keeps happening.'));
window.addEventListener('unhandledrejection', () => toast('Something went wrong. Reload if it keeps happening.'));

registerSW({
  immediate: true,
  onOfflineReady: () => toast('Ready to work offline.'),
});

void boot();
