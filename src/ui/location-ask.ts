import { h } from './dom.ts';
import { locate } from './place.ts';

/**
 * The one-time question about location. Headway's live buses come from riders' phones, so the reason is
 * spelled out first and the browser's own prompt appears only after the rider taps Allow. Saying "Not now"
 * never blocks the app (timetables and search still work). It is asked once per phone.
 */
const KEY = 'headway.locask';

export const locationAsked = (): boolean => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };
const mark = (): void => { try { localStorage.setItem(KEY, '1'); } catch { /* private mode */ } };

export async function askLocationOnce(): Promise<void> {
  if (locationAsked() || !navigator.geolocation) return;
  // Already allowed or already refused in the browser: nothing to ask.
  try {
    const st = await navigator.permissions?.query({ name: 'geolocation' });
    if (st && st.state !== 'prompt') { mark(); return; }
  } catch { /* some browsers cannot query: ask anyway */ }

  const close = (): void => { sheet.remove(); };
  const title = h('h2', { id: 'locask-title' }, 'Allow location');
  const sheet = h('div', { class: 'locask-wrap' },
    h('div', { class: 'locask', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'locask-title' },
      title,
      h('p', null, 'Headway shows where buses are from the phones of riders who choose to share. Allowing location also finds stops near you and starts your trip from where you are.'),
      h('p', { class: 'hint' }, 'Your coordinates stay on your phone. If you share a ride, only how far along the route you are is sent, and it stops when your trip ends.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn go', type: 'button', on: { click: () => { mark(); close(); void locate(); } } }, 'Allow location'),
        h('button', { class: 'btn ghost', type: 'button', on: { click: () => { mark(); close(); } } }, 'Not now'))));
  document.body.appendChild(sheet);
}
