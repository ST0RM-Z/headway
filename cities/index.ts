/**
 * The cities this repo can build. To add one: copy the folder shape of ahmedabad/, then register it here.
 * Pick one with CITY=<id> (default ahmedabad). The app itself imports '@city', so only that city is bundled.
 */
import { CITY as ahmedabad } from './ahmedabad/city.ts';
import { DEMO as ahmedabadDemo } from './ahmedabad/demo.ts';
import type { City, DemoData } from './types.ts';

export const CITIES: Record<string, { city: City; demo: DemoData }> = {
  ahmedabad: { city: ahmedabad, demo: ahmedabadDemo },
};

export function loadCity(id?: string): { city: City; demo: DemoData } {
  const found = CITIES[id || 'ahmedabad'];
  if (!found) throw new Error(`Unknown CITY "${id}". Known: ${Object.keys(CITIES).join(', ')}`);
  return found;
}
