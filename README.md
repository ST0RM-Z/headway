# Headway

Headway is an installable, offline-first bus trip planner for Ahmedabad (AMTS, Janmarg BRTS and GTSL). It is a PWA: open it in a phone browser, add it to the home screen, and it keeps working without a connection.

- Plans trips with up to 3 transfers, with walking between stops, across **AMTS buses, Janmarg BRTS and Metro**. Pick which kinds of transport to use.
- Shows the next scheduled buses at any stop, and every route's stops.
- Runs fully on the device. No server, no accounts, no tracking, no map tiles.
- **Times are from the published schedule, not live positions.** The app says so and shows the date the schedule was built.

## Quick start

```bash
npm install
npm run data -- <path-to-gtfs-folder> --name "<feed name>" --url "<feed url>" [--licence "<licence>"]
npm run dev        # http://localhost:5173
npm test           # unit tests (router, search, GTFS builder, time helpers)
npm run typecheck
npm run build      # writes dist/, including the service worker
npm run bench      # routing speed on the real data (needs the data step first)
```

`npm run data` reads a GTFS folder (`stops.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `calendar.txt`, optional `calendar_dates.txt`) and writes `public/data/timetable.json` plus `build-report.json`. Trips with impossible times (for example a 24-hour jump between stops) are dropped and listed in the report. Trips whose times go backwards are kept with the time corrected, and counted under `adjusted`. The validator runs first and prints what it finds; add `--strict` to stop on validation errors. On the current Ahmedabad feed that is 77 of 14,323 trips.

## Data licence: read before you publish

**The timetable is not in this repository** (`public/data/*` is git-ignored). The feed used during development is a community GTFS compiled by a third party, and it states no licence. Do not publish or deploy a build that contains it until you have permission from the publisher (and ideally from AMTS and Janmarg) and have recorded it with `--licence`. The data script warns when no licence is given.

## Environments and releases

Four environments (dev, sit, uat, prod) with automatic, test-gated promotion, plus Docker images: see [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md).

## Deploying

Any static host works. The site is just `dist/`.

```bash
BASE=/headway/ npm run build   # only needed when serving from a sub-path
```

Build the data first, then build the app. Nothing is deployed from this repo automatically.

## How it works

| Part | Where |
|---|---|
| Compact timetable format and decoder | `src/core/wire.ts` |
| Trip planner (RAPTOR, walking links, midnight and overtaking handling) | `src/core/raptor.ts` |
| Stop and route search (typo and spelling tolerant, Gujarati and Hindi names) | `src/core/search.ts` |
| GTFS to compact timetable | `scripts/gtfs.ts`, `scripts/build-data.ts` |
| Screens (vanilla TypeScript, hash routing) | `src/ui/` |

All times use Asia/Kolkata (fixed +05:30), whatever the phone's time zone is. Walking uses straight-line distance × 1.3 at 1.25 m/s, up to 400 m to a stop. On the real feed a trip search takes about 8 ms (p95 10 ms) on a computer; phones will be slower but well under a second.

## Modes

Each route is tagged `bus`, `brts` or `metro` when the data is built: GTFS `route_type` 0/1/2 means metro, and an agency name containing "Janmarg" or "BRTS" means BRTS. The mode chips only appear for modes the timetable actually contains. The current Ahmedabad feed has AMTS and Janmarg (and GTSL buses) but **no metro**; add a metro GTFS (or a hand-made one) to the same folder before running `npm run data`.

## Demo data

If a build has no real timetable, the app falls back to `public/demo/timetable.json`: 8 made-up lines (buses, BRTS and metro) using real area names, clearly labelled "Demo data" in the app. Regenerate with `npm run demo`.

## Known limits

- No live bus positions or delays.
- The feed has no `calendar_dates.txt`, so public holidays are not modelled. The code supports them if a feed provides them.
- `frequencies.txt` is not supported; the data script stops with an error rather than silently skipping those trips.
- The route sketch is a plain drawing, not a map. There is no free, licence-clean tile source wired in.
- The GTFS has not been run through the official validator yet.

## Live demo

https://headway-two-sooty.vercel.app (demo timetable only).
