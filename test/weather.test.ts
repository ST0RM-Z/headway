import { describe, expect, it } from 'vitest';
import { skyFromCode } from '../src/ui/weather.ts';

describe('skyFromCode', () => {
  it.each([[0, 'clear'], [1, 'clear'], [2, 'cloudy'], [3, 'cloudy'], [45, 'fog'], [53, 'drizzle'], [63, 'rain'], [81, 'rain'], [73, 'snow'], [95, 'storm'], [99, 'storm']])('code %i is %s', (code, sky) => {
    expect(skyFromCode(code)).toBe(sky);
  });
});
