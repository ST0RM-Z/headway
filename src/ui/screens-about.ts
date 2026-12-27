import { CITY } from '@city';
import { SERVICES } from '../config.ts';
import { h } from './dom.ts';

/** The About page: what Headway is, where it depends on outside services, and what it keeps. */
export function renderAbout(): HTMLElement {
  const svc = [SERVICES.mapStyle, SERVICES.photon, SERVICES.nominatim];
  return h('div', { class: 'about' },
    h('section', { class: 'card' },
      h('h2', null, `Made in ${CITY.name}`),
      h('p', null, CITY.aboutText),
      h('p', null, 'Our rule: you should always know what to do next and be able to trust it, even with no signal. So we never show a scheduled time as live.')),
    h('section', { class: 'card' },
      h('h3', null, 'What runs on your phone'),
      h('p', null, 'Trip planning, stop search, the schedule and the built-in list of places all run on your phone, so they work offline. There is no account and no sign-in.')),
    h('section', { class: 'card' },
      h('h3', null, 'Outside services we use today'),
      h('p', { class: 'hint' }, 'These are free community services and are not Indian-owned. We keep each one swappable so Indian providers can replace them where their terms allow.'),
      h('ul', { class: 'plain' }, svc.map((s) => h('li', null, h('strong', null, s.purpose), ` · ${s.host} · ${s.basedOn}`)))),
    h('section', { class: 'card' },
      h('h3', null, 'What we collect'),
      h('p', null, 'Your location stays on your phone and is used only to find stops near you. If you answer "How\'s your ride?", we store your answers, the line, which bus or train it was, the stop you boarded at, the time, and a random code made on your phone to stop spam. How full it is shows to other riders for 15 minutes, with no name or code. No name, no account, no location trail. Answering is always optional. We also count anonymous visits and a few actions (searches, trips planned, lines opened) with no cookie and no code kept on your phone; if a search finds nothing, we save the words typed so the place can be added. To count how many people use Headway, your phone remembers the date you last opened it, and tells us only that this is its first open today, this week, this month or ever. Turn on Do Not Track in your browser and this stops. If you make an account, you sign in with Google (we never see your password) and we keep your email, the username you choose and the icon or small photo you pick. You can delete the profile on the account page. If you switch on "Share my ride" during a journey, we store only how far along the route you are (never your coordinates) with the time, replaced on every update and deleted when you end the journey; riders see one combined position per bus, marked rider-reported. Answers and profiles are stored in Mumbai, India. For the weather on the map we ask a weather service about your area, rounded to about 1 km, with nothing else. When you type a place, the words you typed go to a place-search service (Photon, from OpenStreetMap data) along with your area rounded to about 1 km, only to put nearer places first; a spot you drop on the map is sent so it can be given a name.')),
    h('section', { class: 'card' },
      h('h3', null, 'Map and place data'),
      h('p', null, '© OpenStreetMap contributors. Place names come from OpenStreetMap, which anyone can improve at openstreetmap.org.')),
    h('a', { class: 'btn', href: '#/' }, 'Back to Headway'));
}
