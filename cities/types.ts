/** Everything that differs from one city to the next. The app itself stays the same. */
export type City = {
  id: string;
  name: string;
  /** Where maps open when the rider's position is unknown. */
  centre: { lat: number; lon: number };
  /** Place search, saved places and timetable checks are limited to this box. */
  bounds: { w: number; s: number; e: number; n: number };
  /** The box in words, and how to describe it to a rider. */
  coverage: string;
  coverageArea: string;
  /** An area name riders will recognise, used as a search hint. */
  exampleArea: string;
  title: string;
  description: string;
  aboutText: string;
  /** Localities recognised inside a failed search (owner report). */
  localities: string[];
};

/** Made-up stops and lines for builds that have no real timetable. */
export type DemoData = {
  stops: Record<string, [name: string, lat: number, lon: number]>;
  lines: { id: string; long: string; stops: string[]; first: number; last: number; wd: number; we: number; agency: string; mps?: number }[];
  agencies: Record<string, string>;
  /** Agencies whose demo lines are metro (GTFS route_type 1). */
  metroAgencies: string[];
};
