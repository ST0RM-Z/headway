const KEY = 'headway.saved.v1';

/** Starred stops, kept in this browser only. Storage can be missing or throw, so every access is guarded. */
export function getSaved(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 30) : [];
  } catch {
    return [];
  }
}

export function isSaved(id: string): boolean {
  return getSaved().includes(id);
}

export function toggleSaved(id: string): boolean {
  const cur = getSaved();
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [id, ...cur];
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* private mode or storage full: the star just will not stick */
  }
  return next.includes(id);
}
