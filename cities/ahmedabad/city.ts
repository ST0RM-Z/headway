import type { City } from '../types.ts';
import { LOCALITIES } from './areas.ts';

export const CITY: City = {
  id: 'ahmedabad',
  name: 'Ahmedabad',
  centre: { lat: 23.0225, lon: 72.5714 },
  bounds: { w: 72.3, s: 22.85, e: 72.85, n: 23.35 },
  coverage: 'Ahmedabad and Gandhinagar',
  coverageArea: 'Ahmedabad area (including Gandhinagar)',
  exampleArea: 'South Bopal',
  title: 'Headway: Ahmedabad bus planner',
  description: 'Offline bus trip planner for Ahmedabad (AMTS and BRTS). Scheduled times, not live.',
  aboutText: 'Headway is a free trip planner for Ahmedabad buses, BRTS and metro, built in India by an independent developer. It is not run by the bus operators or the city.',
  localities: LOCALITIES,
};
