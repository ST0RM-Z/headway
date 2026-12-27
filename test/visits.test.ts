import { describe, expect, it } from 'vitest';
import { visitEvents } from '../src/ui/analytics.ts';

describe('which "first open" counts a visit sends', () => {
  it('a brand-new phone is a new user, and first for the day, week and month', () => {
    expect(visitEvents(null, '2026-12-28', false)).toEqual(['day_first', 'week_first', 'month_first', 'first_ever']);
  });
  it('someone who used the app before this counting began is not new', () => {
    expect(visitEvents(null, '2026-12-28', true)).toEqual(['day_first', 'week_first', 'month_first']);
  });
  it('a second open on the same day counts nothing', () => {
    expect(visitEvents('2026-12-28', '2026-12-28', true)).toEqual([]);
  });
  it('the next day in the same week counts only the day', () => {
    expect(visitEvents('2026-12-28', '2026-12-29', true)).toEqual(['day_first']);
  });
  it('weeks start on Monday, so Sunday to Monday is a new week', () => {
    expect(visitEvents('2026-12-27', '2026-12-28', true)).toEqual(['day_first', 'week_first']);
  });
  it('a new month inside the same week counts the month too', () => {
    expect(visitEvents('2026-12-31', '2027-01-01', true)).toEqual(['day_first', 'month_first']);
  });
  it('a stored value that is not a date is ignored', () => {
    expect(visitEvents('junk', '2026-12-28', true)).toEqual(['day_first', 'week_first', 'month_first']);
  });
});
