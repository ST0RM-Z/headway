const cleanups: (() => void)[] = [];

/** A screen registers cleanups (timers, maps); they all run when the route changes. */
export function onLeave(fn: () => void): void {
  cleanups.push(fn);
}
export function runCleanup(): void {
  for (const fn of cleanups.splice(0)) {
    try { fn(); } catch { /* a failing cleanup must not block navigation */ }
  }
}

export type HashRoute = { path: string[]; q: URLSearchParams };
