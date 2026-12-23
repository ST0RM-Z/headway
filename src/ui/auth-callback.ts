import { REPORTS_KEY, SERVICES } from '../config.ts';
import { storeAccountSession } from './account.ts';
import { storeAdminSession } from './admin.ts';
import { takeFlow, type Next } from './pkce.ts';

/**
 * Finishes a sign-in when the page opens. Only a ?code= for a sign-in that this phone started in the last ten minutes
 * is accepted, and it is exchanged on the server together with the phone's secret. A session placed in the address
 * (#access_token=...) is never accepted, so a crafted link cannot sign anyone in as somebody else.
 */
export async function captureAuthSession(): Promise<Next | null> {
  if (/[#&]access_token=/.test(location.hash)) { history.replaceState(null, '', location.pathname); return null; }
  const q = new URLSearchParams(location.search);
  const code = q.get('code'), next = q.get('next');
  if (!code || (next !== 'account' && next !== 'admin')) return null;
  const verifier = takeFlow(next);
  history.replaceState(null, '', `${location.pathname}#/${next}`);
  if (!verifier) return null;
  try {
    const r = await fetch(`${SERVICES.reports.url}/auth/v1/token?grant_type=pkce`, { method: 'POST', headers: { apikey: REPORTS_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ auth_code: code, code_verifier: verifier }) });
    if (!r.ok) return null;
    const j = await r.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!j.access_token) return null;
    const secs = Number(j.expires_in ?? 3600);
    if (next === 'account') storeAccountSession(j.access_token, j.refresh_token ?? '', secs); else storeAdminSession(j.access_token, secs);
    return next;
  } catch { return null; }
}
