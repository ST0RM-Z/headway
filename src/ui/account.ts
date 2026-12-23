import { REPORTS_KEY, SERVICES } from '../config.ts';
import { clear, h } from './dom.ts';
import { icon } from './icons.ts';
import { onLeave } from './lifecycle.ts';
import { startFlow } from './pkce.ts';
import { placesCard } from './account-places.ts';
import type { Timetable } from '../core/types.ts';

/**
 * Rider accounts. Sign-in is Google only, handled by Supabase Auth (we never see a password).
 * The profile is a username plus an icon or a small photo. Nothing about where a rider is lives here.
 */
const KEY = 'headway.acct';
const BASE = SERVICES.reports.url;
type Sess = { access: string; refresh: string; expires: number; uid: string; email: string };
export type Profile = { user_id: string; username: string; avatar: string; photo_url: string | null };

/** The ids are stored in the database (and checked there), so they stay; only the picture is an emoji. */
export const AVATARS: { id: string; label: string; emoji: string; bg: string }[] = [
  { id: 'bus', label: 'Bus', emoji: '🚌', bg: '#f3d9d4' },
  { id: 'brts', label: 'BRTS', emoji: '🚍', bg: '#d3ebdd' },
  { id: 'metro', label: 'Metro', emoji: '🚇', bg: '#d4e1f6' },
  { id: 'walk', label: 'Walker', emoji: '🚶', bg: '#f5e2c9' },
  { id: 'nearby', label: 'Pin', emoji: '📍', bg: '#e3d8f1' },
  { id: 'go', label: 'Route', emoji: '🧭', bg: '#cfe6e9' },
];

const claims = (token: string): { sub?: string; email?: string } => {
  try { return JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: string; email?: string }; } catch { return {}; }
};

function read(): Sess | null { try { return JSON.parse(localStorage.getItem(KEY) ?? '') as Sess; } catch { return null; } }
function write(s: Sess | null): void { try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* private mode */ } }
export const signedIn = (): boolean => read() !== null;

/** The rider's own avatar is remembered on this phone so the top-right icon can show it without a network call. */
const PKEY = 'headway.prof';
type Shown = Pick<Profile, 'avatar' | 'photo_url'>;
function cacheProfile(p: Shown | null): void {
  try { if (p) localStorage.setItem(PKEY, JSON.stringify({ avatar: p.avatar, photo_url: p.photo_url })); else localStorage.removeItem(PKEY); } catch { /* private mode */ }
  paintHeader();
}
function cached(): Shown | null { try { return signedIn() ? (JSON.parse(localStorage.getItem(PKEY) ?? '') as Shown) : null; } catch { return null; } }

/** What the top-right account link shows: the rider's avatar when signed in with a profile, else the plain person icon. */
export function headerIcon(): Element {
  const c = cached();
  return c ? avatarEl(c, 32) : icon('user', 22);
}
function paintHeader(): void {
  document.querySelectorAll('.acctlink').forEach((a) => { clear(a as HTMLElement); a.appendChild(headerIcon()); });
}
/** At start-up: if signed in but nothing is remembered yet (new phone), fetch once and remember. */
export async function syncHeaderAvatar(): Promise<void> {
  const s = await token();
  if (!s) { cacheProfile(null); return; }
  try { cacheProfile(await loadProfile(s)); } catch { /* offline: keep what we have */ }
}

/** Keeps the session the server handed back after a successful code exchange (see auth-callback.ts). */
export function storeAccountSession(access: string, refresh: string, expiresIn: number): void {
  const c = claims(access);
  write({ access, refresh, expires: Date.now() + expiresIn * 1000, uid: c.sub ?? '', email: c.email ?? '' });
}

/** Is Google switched on for this project? Asked first, so a rider never lands on a raw error page. */
export async function googleEnabled(): Promise<boolean | null> {
  try {
    const r = await fetch(`${BASE}/auth/v1/settings`, { headers: { apikey: REPORTS_KEY } });
    if (!r.ok) return null;
    return ((await r.json()) as { external?: { google?: boolean } }).external?.google === true;
  } catch { return null; }
}

export function signInWithGoogle(): void {
  void startFlow('account').then((challenge) => {
    const back = encodeURIComponent(`${location.origin}/?next=account`);
    location.href = `${BASE}/auth/v1/authorize?provider=google&redirect_to=${back}&code_challenge=${challenge}&code_challenge_method=s256`;
  });
}

/** A token that is good for at least a minute, refreshed when needed; null means sign in again. */
export async function token(): Promise<Sess | null> {
  const s = read();
  if (!s) return null;
  if (s.expires - Date.now() > 60_000) return s;
  try {
    const r = await fetch(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: REPORTS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh }) });
    if (!r.ok) { if (r.status >= 400 && r.status < 500) write(null); return r.status >= 500 ? s : null; }
    const j = await r.json() as { access_token: string; refresh_token: string; expires_in: number };
    const n = { ...s, access: j.access_token, refresh: j.refresh_token, expires: Date.now() + j.expires_in * 1000 };
    write(n);
    return n;
  } catch { return s.expires > Date.now() ? s : null; }
}

export async function signOut(): Promise<void> {
  const s = read();
  write(null);
  cacheProfile(null);
  if (s) try { await fetch(`${BASE}/auth/v1/logout`, { method: 'POST', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}` } }); } catch { /* already signed out here */ }
}

const rest = (path: string, s: Sess, init: RequestInit = {}): Promise<Response> =>
  fetch(`${BASE}${path}`, { ...init, headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}`, 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });

/** Asks the server whether this signed-in account is the owner. The answer comes from the database, never from the app. */
export async function isOwner(s: Sess): Promise<boolean> {
  try { const r = await rest('/rest/v1/rpc/is_admin', s, { method: 'POST', body: '{}' }); return r.ok && (await r.json()) === true; } catch { return false; }
}

export async function loadProfile(s: Sess): Promise<Profile | null> {
  const r = await rest(`/rest/v1/profiles?user_id=eq.${s.uid}&select=user_id,username,avatar,photo_url`, s);
  if (!r.ok) throw new Error('load');
  const p = ((await r.json()) as Profile[])[0] ?? null;
  cacheProfile(p);
  return p;
}

export const USERNAME = /^[A-Za-z0-9_.]{3,20}$/;

/** Create or update. Returns 'taken' when someone else already has that username. */
export async function saveProfile(s: Sess, username: string, avatar: string, photoUrl: string | null): Promise<'ok' | 'taken' | 'error'> {
  const r = await rest('/rest/v1/profiles?on_conflict=user_id', s, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ user_id: s.uid, username, avatar, photo_url: photoUrl }) });
  if (r.ok) { cacheProfile({ avatar, photo_url: photoUrl }); return 'ok'; }
  const body = await r.text();
  return r.status === 409 || body.includes('23505') ? 'taken' : 'error';
}

/** Shrink to a 160 px square JPEG on the phone first, so a photo never costs more than a few KB. */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas');
  c.width = c.height = 160;
  c.getContext('2d')!.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 160, 160);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('photo'))), 'image/jpeg', 0.85));
}

export async function uploadPhoto(s: Sess, blob: Blob): Promise<string | null> {
  const path = `${s.uid}/avatar.jpg`;
  const r = await fetch(`${BASE}/storage/v1/object/avatars/${path}`, { method: 'POST', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}`, 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: blob });
  return r.ok ? `${BASE}/storage/v1/object/public/avatars/${path}?v=${Date.now()}` : null;
}

export async function deleteProfile(s: Sess): Promise<boolean> {
  try { await fetch(`${BASE}/storage/v1/object/avatars/${s.uid}/avatar.jpg`, { method: 'DELETE', headers: { apikey: REPORTS_KEY, Authorization: `Bearer ${s.access}` } }); } catch { /* no photo */ }
  const r = await rest(`/rest/v1/profiles?user_id=eq.${s.uid}`, s, { method: 'DELETE' });
  if (r.ok) cacheProfile(null);
  return r.ok;
}

export function avatarEl(p: Pick<Profile, 'avatar' | 'photo_url'> | null, size = 56): HTMLElement {
  const a = AVATARS.find((x) => x.id === p?.avatar) ?? AVATARS[0]!;
  if (p?.avatar === 'photo' && p.photo_url) return h('img', { class: 'avatar', src: p.photo_url, alt: '', width: String(size), height: String(size), style: `width:${size}px;height:${size}px` });
  const el = h('span', { class: 'avatar emoji', role: 'img', 'aria-label': a.label, style: `width:${size}px;height:${size}px;background:${a.bg};font-size:${Math.round(size * 0.55)}px` }, a.emoji);
  return el;
}

export function renderAccount(tt: Timetable): HTMLElement {
  const root = h('div', { class: 'account' });
  let justSaved = false;
  const view = (...n: Node[]): void => { clear(root); n.forEach((x) => root.appendChild(x)); };

  const signedOutView = (note?: string): void => view(
    h('section', { class: 'card' },
      h('h2', null, 'Your Headway account'),
      h('p', { class: 'hint' }, 'Pick a username and a picture so other riders see you, not your email. Riding and planning trips always work without an account.'),
      note ? h('p', { class: 'error-text', role: 'alert' }, note) : null,
      h('button', { class: 'btn go', type: 'button', on: { click: () => void googleEnabled().then((ok) => {
        if (ok === false) signedOutView('Sign-in is not switched on yet. Please try again later.');
        else if (ok === null) signedOutView('Could not reach the sign-in service. Check your connection and try again.');
        else signInWithGoogle();
      }) } }, 'Continue with Google'),
      h('p', { class: 'hint' }, 'We use Google only to confirm who you are. We never see your Google password, and we do not post anything.')));

  const profileView = (s: Sess, existing: Profile | null): void => {
    let avatar = existing?.avatar ?? 'bus', photoUrl = existing?.photo_url ?? null, newPhoto: Blob | null = null;
    // One preview address per chosen photo, released when the photo is replaced, saved or the screen is left.
    let previewUrl: string | null = null;
    const setPreview = (b: Blob | null): void => { if (previewUrl) URL.revokeObjectURL(previewUrl); previewUrl = b ? URL.createObjectURL(b) : null; };
    onLeave(() => setPreview(null));
    const name = h('input', { type: 'text', value: existing?.username ?? '', maxLength: 20, autocomplete: 'off', autocapitalize: 'none', 'aria-label': 'Username', placeholder: 'username' });
    const msg = h('p', { class: justSaved ? 'hint' : 'error-text', role: 'alert' }, justSaved ? 'Saved.' : '');
    justSaved = false;
    const preview = h('div', { class: 'avpreview' });
    const picks = h('div', { class: 'avpicks', role: 'radiogroup', 'aria-label': 'Picture' });
    const paint = (): void => {
      clear(preview); preview.appendChild(avatarEl({ avatar, photo_url: previewUrl ?? photoUrl }, 72));
      clear(picks);
      for (const a of AVATARS) picks.appendChild(h('button', { type: 'button', class: `avbtn${avatar === a.id ? ' on' : ''}`, role: 'radio', 'aria-checked': String(avatar === a.id), 'aria-label': a.label, on: { click: () => { avatar = a.id; paint(); } } }, avatarEl({ avatar: a.id, photo_url: null }, 38)));
    };
    const file = h('input', { type: 'file', accept: 'image/*', class: 'sr', 'aria-label': 'Choose a photo', on: { change: () => {
      const f = file.files?.[0]; if (!f) return;
      void shrinkPhoto(f).then((b) => { newPhoto = b; setPreview(b); avatar = 'photo'; paint(); }).catch(() => { msg.textContent = 'Could not read that photo.'; });
    } } });
    const save = h('button', { class: 'btn go', type: 'button' }, 'Save');
    save.addEventListener('click', () => void (async () => {
      const u = name.value.trim();
      if (!USERNAME.test(u)) { msg.textContent = 'Use 3 to 20 letters, numbers, dots or underscores.'; return; }
      msg.textContent = ''; save.disabled = true;
      const live = await token();
      if (!live) { signedOutView('Your sign-in expired. Please sign in again.'); return; }
      if (newPhoto) { const url = await uploadPhoto(live, newPhoto); if (url) { photoUrl = url; newPhoto = null; setPreview(null); } else { msg.textContent = 'Could not upload the photo. Try a smaller one.'; save.disabled = false; return; } }
      const res = await saveProfile(live, u, avatar === 'photo' && !photoUrl ? 'bus' : avatar, photoUrl);
      save.disabled = false;
      if (res === 'taken') msg.textContent = 'That username is taken. Try another.';
      else if (res === 'error') msg.textContent = 'Could not save. Check your connection and try again.';
      else { justSaved = true; profileView(live, { user_id: live.uid, username: u, avatar: avatar === 'photo' && !photoUrl ? 'bus' : avatar, photo_url: photoUrl }); }
    })());
    paint();
    const ownerCard = h('section', { class: 'card', hidden: true }, h('h3', null, 'Owner'), h('p', { class: 'hint' }, 'Rider answers and usage.'), h('a', { class: 'btn go', href: '#/admin' }, 'Open admin dashboard'));
    void isOwner(s).then((yes) => { if (yes) ownerCard.hidden = false; });
    view(
      h('section', { class: 'card' },
        h('h2', null, existing ? 'Your profile' : 'Set up your profile'),
        h('p', { class: 'hint' }, s.email),
        preview, picks,
        h('label', { class: 'btn ghost photo' }, 'Use my own photo', file),
        h('label', { class: 'fld' }, 'Username', name),
        msg, save),
      ownerCard,
      placesCard(tt, token),
      h('section', { class: 'card' },
        h('button', { class: 'btn ghost', type: 'button', on: { click: () => void signOut().then(() => signedOutView()) } }, 'Sign out'),
        existing ? h('button', { class: 'btn ghost danger', type: 'button', on: { click: () => { if (confirm('Delete your username and photo? You can set up again any time.')) void token().then((t) => t && deleteProfile(t)).then(() => void load()); } } }, 'Delete my profile') : null));
  };

  const load = async (): Promise<void> => {
    const s = await token();
    if (!s) { signedOutView(); return; }
    view(h('p', { class: 'boot' }, 'Loading…'));
    try { profileView(s, await loadProfile(s)); } catch { view(h('section', { class: 'card error' }, h('p', null, 'Could not load your profile. Check your connection.'), h('button', { class: 'btn', type: 'button', on: { click: () => void load() } }, 'Try again'))); }
  };
  void load();
  return root;
}
