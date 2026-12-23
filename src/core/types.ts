export type LatLon = { lat: number; lon: number };

export type Stop = { id: string; name: string; lat: number; lon: number };
export type Mode = 'bus' | 'brts' | 'metro';
export const MODES: readonly Mode[] = ['bus', 'brts', 'metro'];
export const MODE_LABEL: Record<Mode, string> = { bus: 'Bus', brts: 'BRTS', metro: 'Metro' };
export type Route = { id: string; short: string; long: string; mode: Mode };

/** All trips of one route with the same headsign and the same stop sequence. */
export type Pattern = {
  route: number;
  headsign: string;
  /** Stop indices in travel order (a stop may occur twice in a loop). */
  stops: Int32Array;
  trips: number;
  /** Seconds since service-day midnight (not wrapped: 25:10 = 90600), flat [trip * stops.length + i]. */
  arr: Int32Array;
  dep: Int32Array;
  /** Service index per trip. */
  svc: Int32Array;
  /** True if no trip overtakes another at any stop (enables binary search). */
  fifo: boolean;
};

export type Service = {
  /** Monday-first. */
  days: boolean[];
  /** Local day numbers (days since 1970-01-01), inclusive. */
  start: number;
  end: number;
};

export type Timetable = {
  builtAt: string;
  serviceStart: number;
  serviceEnd: number;
  sources: { name: string; url: string; licence: string }[];
  stops: Stop[];
  routes: Route[];
  patterns: Pattern[];
  services: Service[];
  /** day number -> service indices added / removed by calendar_dates. */
  exceptions: Map<number, { add: number[]; remove: number[] }>;
  /** Per stop: flat pairs [patternIdx, positionInPattern, ...]. */
  stopPatterns: Int32Array[];
};

/** `modes` limits which kinds of service may be used; omitted means all of them. */
export type Query = { from: LatLon; to: LatLon; departAt: number; maxTransfers?: number; modes?: Mode[]; maxWalk?: number };

export type Leg =
  | { kind: 'walk'; from: LatLon; to: LatLon; seconds: number; fromStop?: number; toStop?: number }
  | {
      kind: 'ride';
      route: number;
      mode: Mode;
      routeName: string;
      headsign: string;
      fromStop: number;
      toStop: number;
      /** Stop indices from boarding to alighting, inclusive. */
      stops: number[];
      departs: number;
      arrives: number;
    };

/** Times are epoch seconds. */
export type Itinerary = { legs: Leg[]; departs: number; arrives: number; transfers: number };

export type Departure = {
  route: number;
  mode: Mode;
  routeName: string;
  headsign: string;
  /** Epoch seconds. */
  departs: number;
  pattern: number;
};
