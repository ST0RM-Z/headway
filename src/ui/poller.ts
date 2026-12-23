/**
 * Polling that is gentle on the free servers: it waits a little longer after each failure (up to two minutes),
 * spreads phones out with a random +/-20% so they do not all call at the same second, and makes no requests
 * while the screen is hidden. Showing the screen again checks straight away.
 */
const MAX_MS = 120_000;

/** `rand` is 0..1. After failures the wait doubles each time; with none it is the base +/-20%. */
export function nextDelay(base: number, failures: number, rand: number): number {
  if (failures > 0) return Math.min(base * 2 ** failures, MAX_MS);
  return Math.round(base * (0.8 + 0.4 * rand));
}

export type Poller = { stop: () => void };

/** `fn` resolves true when the server answered, false when it did not. */
export function startPoller(fn: () => Promise<boolean>, baseMs: number): Poller {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;
  let stopped = false;
  let running = false;

  const schedule = (): void => {
    clearTimeout(timer);
    if (stopped || document.hidden) return; // resumes on visibilitychange
    timer = setTimeout(() => void tick(), nextDelay(baseMs, failures, Math.random()));
  };
  const tick = async (): Promise<void> => {
    if (stopped || running || document.hidden) return;
    running = true;
    try { failures = (await fn()) ? 0 : failures + 1; } catch { failures += 1; }
    running = false;
    schedule();
  };
  const onVisible = (): void => {
    if (stopped || document.hidden) return;
    clearTimeout(timer);
    void tick();
  };
  document.addEventListener('visibilitychange', onVisible);
  void tick();
  return { stop: () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); } };
}
