import { CITY } from '@city';
import { isDaylight } from '../core/sun.ts';

/** Dark from sunset to sunrise in the city, and whenever the phone itself is set to dark mode. */
export function isDarkNow(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches || !isDaylight(Date.now(), CITY.centre.lat, CITY.centre.lon);
}

function apply(): void {
  const dark = isDarkNow();
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#f2f2f7');
}

/** Sets the theme now, and keeps it right while the app stays open. */
export function startTheme(): void {
  apply();
  setInterval(apply, 60 * 1000);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', apply);
  document.addEventListener('visibilitychange', apply);
}
