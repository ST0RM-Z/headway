// Ahmedabad has a fixed offset (IST, no DST). Using a constant keeps every device, including
// ones set to another time zone, showing Ahmedabad local time.
export const IST_OFFSET = 19800;

export type Local = { dayNum: number; sec: number };

export function localParts(epoch: number): Local {
  const l = epoch + IST_OFFSET;
  const dayNum = Math.floor(l / 86400);
  return { dayNum, sec: l - dayNum * 86400 };
}

export function midnightEpoch(dayNum: number): number {
  return dayNum * 86400 - IST_OFFSET;
}

/** 'YYYYMMDD' or 'YYYY-MM-DD' -> local day number. */
export function ymdToDayNum(s: string): number {
  const t = s.replace(/-/g, '');
  if (!/^\d{8}$/.test(t)) throw new Error(`bad date '${s}'`);
  const y = +t.slice(0, 4);
  const m = +t.slice(4, 6);
  const d = +t.slice(6, 8);
  const ms = Date.UTC(y, m - 1, d);
  const chk = new Date(ms);
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== m - 1 || chk.getUTCDate() !== d) {
    throw new Error(`bad date '${s}'`);
  }
  return Math.round(ms / 86400000);
}

export function dayNumToYmd(dayNum: number): string {
  const d = new Date(dayNum * 86400000);
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(d.getUTCFullYear(), 4)}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

/** 0 = Monday ... 6 = Sunday. 1970-01-01 was a Thursday. */
export function weekday(dayNum: number): number {
  return (((dayNum + 3) % 7) + 7) % 7;
}

export function nowEpoch(): number {
  return Math.floor(Date.now() / 1000);
}

/** Seconds since midnight (may exceed 86399) -> "5:10 am". */
export function formatClock(sec: number): string {
  const s = ((Math.round(sec) % 86400) + 86400) % 86400;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ap = h < 12 ? 'am' : 'pm';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`;
}

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today" / "Tomorrow" / "Yesterday" / "Thu 19 Nov" relative to refDayNum. */
export function dayLabel(dayNum: number, refDayNum: number): string {
  const diff = dayNum - refDayNum;
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const d = new Date(dayNum * 86400000);
  return `${WD[weekday(dayNum)]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`;
}

/** Clock time of an epoch, with the day when it is not the reference day. */
export function formatWhen(epoch: number, refDayNum: number): string {
  const { dayNum, sec } = localParts(epoch);
  const c = formatClock(sec);
  return dayNum === refDayNum ? c : `${dayLabel(dayNum, refDayNum)} ${c}`;
}

export function formatDuration(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${r} min`;
}

/** Parse "HH:MM" (24 h) or "h:mm am/pm" to seconds since midnight, or null. */
export function parseClock(text: string): number | null {
  const t = text.trim().toLowerCase();
  const m = /^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/.exec(t);
  if (!m) return null;
  let h = +(m[1] as string);
  const min = +(m[2] as string);
  const ap = m[3];
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (ap === 'pm' ? 12 : 0);
  } else if (h > 23) return null;
  return h * 3600 + min * 60;
}
