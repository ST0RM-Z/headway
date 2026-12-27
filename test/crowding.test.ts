import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crowdText, markAsked, wasAsked } from '../src/ui/crowding.ts';
import { flushOutbox } from '../src/ui/feedback.ts';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});

describe('crowding status', () => {
  it('says how full, how many riders and how old', () => {
    expect(crowdText({ level: 2, riders: 1, age: 180, stop: null }, 'bus')).toBe('Seats left · 1 rider · 3 min ago');
    expect(crowdText({ level: 4, riders: 3, age: 20, stop: null }, 'brts')).toBe('Packed · 3 riders · just now');
  });
  it('says a train answer is about one coach', () => {
    expect(crowdText({ level: 1, riders: 2, age: 60, stop: null }, 'metro')).toBe('Plenty of room · 2 riders (their coach) · 1 min ago');
  });
});

describe('one question per ride', () => {
  it('remembers this ride but not the next one', () => {
    expect(wasAsked('M1|0|100')).toBe(false);
    markAsked('M1|0|100');
    expect(wasAsked('M1|0|100')).toBe(true);
    expect(wasAsked('M1|0|700')).toBe(false);
  });
  it('forgets rides older than a day', () => {
    markAsked('old', 0);
    markAsked('new', 90_000_000);
    expect([wasAsked('old'), wasAsked('new')]).toEqual([false, true]);
  });
});

describe('a database without the new columns yet', () => {
  it('still receives the answer, without them', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('fetch', async (_u: string, init: { body: string }) => {
      const b = JSON.parse(init.body) as Record<string, unknown>;
      bodies.push(b);
      return 'trip_key' in b ? { ok: false, status: 400 } : { ok: true, status: 201 };
    });
    localStorage.setItem('headway.outbox', JSON.stringify([{ route_id: 'R1', crowding: 2, trip_key: 'T', answered_at: 'now' }]));
    await flushOutbox();
    expect(bodies).toHaveLength(2);
    expect(Object.keys(bodies[1]!).sort()).toEqual(['crowding', 'device_id', 'route_id']);
    expect(localStorage.getItem('headway.outbox')).toBe('[]');
  });
});
