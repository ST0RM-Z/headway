import { describe, expect, it } from 'vitest';
import { GO_LEAD_S, goOpen, goOpensAt } from '../src/ui/go-window.ts';

const dep = 1_000_000;
describe('go window', () => {
  it('opens 30 minutes before departure', () => {
    expect(GO_LEAD_S).toBe(1800);
    expect(goOpensAt(dep)).toBe(dep - 1800);
  });
  it('is closed more than 30 minutes before the bus', () => {
    expect(goOpen(dep, dep - 1801)).toBe(false);
    expect(goOpen(dep, dep - 331 * 60)).toBe(false);
  });
  it('is open from exactly 30 minutes before, and while the bus is under way', () => {
    expect(goOpen(dep, dep - 1800)).toBe(true);
    expect(goOpen(dep, dep)).toBe(true);
    expect(goOpen(dep, dep + 3600)).toBe(true);
  });
});
