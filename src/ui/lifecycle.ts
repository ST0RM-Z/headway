let cleanup: (() => void) | null = null;

/** A screen registers a cleanup (e.g. clearing a refresh timer); it runs when the route changes. */
export function onLeave(fn: () => void): void {
  cleanup = fn;
}
export function runCleanup(): void {
  cleanup?.();
  cleanup = null;
}

export type HashRoute = { path: string[]; q: URLSearchParams };
