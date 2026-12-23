import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextDelay, startPoller } from '../src/ui/poller.ts';

describe('nextDelay', () => {
  it('stays within 20% of the base when things are fine', () => {
    for (const r of [0, 0.5, 0.999]) { const d = nextDelay(15000, 0, r); expect(d).toBeGreaterThanOrEqual(12000); expect(d).toBeLessThanOrEqual(18000); }
  });
  it('doubles after each failure and is capped at two minutes', () => {
    expect(nextDelay(15000, 1, 0.5)).toBe(30000);
    expect(nextDelay(15000, 2, 0.5)).toBe(60000);
    expect(nextDelay(15000, 3, 0.5)).toBe(120000);
    expect(nextDelay(15000, 9, 0.5)).toBe(120000);
  });
});

describe('startPoller', () => {
  let hidden = false;
  const listeners: (() => void)[] = [];
  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false; listeners.length = 0;
    vi.stubGlobal('document', { get hidden() { return hidden; }, addEventListener: (_: string, f: () => void) => listeners.push(f), removeEventListener: (_: string, f: () => void) => { listeners.splice(listeners.indexOf(f), 1); } });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('runs at once, then on the interval', async () => {
    const fn = vi.fn(async () => true);
    const p = startPoller(fn, 15000);
    await vi.advanceTimersByTimeAsync(0); expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(15000); expect(fn).toHaveBeenCalledTimes(2);
    p.stop();
  });
  it('makes no requests while the screen is hidden, and catches up when it is shown again', async () => {
    const fn = vi.fn(async () => true);
    const p = startPoller(fn, 15000);
    await vi.advanceTimersByTimeAsync(0);
    hidden = true;
    await vi.advanceTimersByTimeAsync(120000);
    expect(fn).toHaveBeenCalledTimes(1);
    hidden = false; listeners.forEach((f) => f());
    await vi.advanceTimersByTimeAsync(0);
    expect(fn).toHaveBeenCalledTimes(2);
    p.stop();
  });
  it('backs off while the server fails, and returns to normal once it answers', async () => {
    let ok = false;
    const fn = vi.fn(async () => ok);
    const p = startPoller(fn, 15000);
    await vi.advanceTimersByTimeAsync(0); expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(29000); expect(fn).toHaveBeenCalledTimes(1); // waits 30 s, not 15
    await vi.advanceTimersByTimeAsync(1000); expect(fn).toHaveBeenCalledTimes(2);
    ok = true;
    await vi.advanceTimersByTimeAsync(60000); expect(fn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(15000); expect(fn).toHaveBeenCalledTimes(4);
    p.stop();
  });
  it('stop ends everything', async () => {
    const fn = vi.fn(async () => true);
    const p = startPoller(fn, 15000);
    await vi.advanceTimersByTimeAsync(0);
    p.stop();
    await vi.advanceTimersByTimeAsync(100000);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(listeners).toHaveLength(0);
  });
});
