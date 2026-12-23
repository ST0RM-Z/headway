/**
 * Every outside service Headway talks to, in one place. Each is replaceable: change the entry here
 * (and, for the geocoder, its response mapping in ui/geocode.ts) and nothing else in the app moves.
 * Anything that is not listed here runs on the phone, with no server.
 *
 * `origin` says who runs it today, so the About page can state it truthfully.
 */
export const SERVICES = {
  /** Vector map style and tiles. */
  mapStyle: { url: 'https://tiles.openfreemap.org/styles/positron', host: 'tiles.openfreemap.org', purpose: 'Map pictures', basedOn: 'OpenStreetMap data' },
  /** Place search as you type. */
  photon: { url: 'https://photon.komoot.io', host: 'photon.komoot.io', purpose: 'Searching places by name', basedOn: 'OpenStreetMap data' },
  /** Place search on tap, and the fallback when Photon fails. */
  nominatim: { url: 'https://nominatim.openstreetmap.org', host: 'nominatim.openstreetmap.org', purpose: 'Searching more places on tap', basedOn: 'OpenStreetMap data' },
  /** Dark version of the same map, used after sunset. */
  mapStyleDark: { url: 'https://tiles.openfreemap.org/styles/dark', host: 'tiles.openfreemap.org', purpose: 'Night map pictures', basedOn: 'OpenStreetMap data' },
  /** Current weather for the map animation. Only your place, rounded to about 1 km, is sent. */
  weather: { url: 'https://api.open-meteo.com', host: 'api.open-meteo.com', purpose: 'Current weather for the map animation (your area, rounded to about 1 km)', basedOn: 'Open-Meteo' },
  /** Anonymous rider answers. Our own database, hosted in Mumbai. */
  reports: { url: 'https://gizesrifzmtwqzxobnny.supabase.co', host: 'gizesrifzmtwqzxobnny.supabase.co', purpose: 'Anonymous rider answers, stored in Mumbai, India', basedOn: 'Supabase (Postgres)' },
} as const;

/** Publishable key: safe to ship. It can only add a report and read a line summary; row-level security blocks everything else. */
export const REPORTS_KEY = 'sb_publishable_5oc8VxwJyPrqRugjN3i0_Q_hbrorfui';

/** Area the place searches are limited to: Ahmedabad and Gandhinagar. */
export const AREA = { w: 72.3, s: 22.85, e: 72.85, n: 23.35 } as const;
