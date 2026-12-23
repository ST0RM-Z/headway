# How much traffic can Headway handle?

Written 2026-12-24. Vendor limits change: check the two pricing pages before relying on a number.

## Where the limits come from

| Part | Free-tier limit that matters | Source |
|---|---|---|
| Vercel Hobby (the website files) | 100 GB data transfer, 1,000,000 edge requests, 1,000,000 function invocations per month. Non-commercial use only. Vercel can pause a Hobby team that goes over. | vercel.com/docs/plans/hobby, vercel.com/docs/limits/fair-use-guidelines |
| Supabase Free (reports, events, sign-in, live dots) | 500 MB database, 5 GB egress, 1 GB file storage, 50,000 monthly active users, unlimited API requests, shared CPU with 500 MB RAM. Paused after a week with no activity. | supabase.com/pricing |

Headway has no server code of its own, so Vercel only serves static files.

## Rough ceilings (estimates, not measurements)

The app is built so most traffic never reaches a server: the whole app and the demo timetable are cached on the phone after the first visit, and routing runs on the phone.

- **New installs per month, Vercel:** the app is about 25 files and about 3 MB after compression, and a first visit downloads all of it. 100 GB / 3 MB is about 30,000 first-time visitors a month. The 1,000,000 request limit allows a similar number (25 requests each). Returning visitors cost far less because the service worker only checks `version.json`. Real numbers will differ: use Vercel's Usage page.
- **Riders on a live trip, Supabase:** the ride screen asks for the bus position every 15 seconds, so a 30-minute ride is about 120 small requests, a few hundred KB. 5 GB of egress is on the order of 10,000 to 20,000 rides a month. Avatar photos count too: they are limited to 200 KB each.
- **Sign-ins:** 50,000 monthly active users, far above anything near-term.
- **Database size:** 500 MB. Events are small rows and are the main thing that grows. Check the size monthly.

## Limits the app enforces itself (per rider, phone and network)

These are in `supabase/migrations/`, and tested in `supabase/tests/`.

| What | Limit |
|---|---|
| Usage events from one visit (session) | 300 per hour |
| Usage events from one network address | 3,000 per 2 hours |
| Usage events from everyone | 50,000 per hour |
| Ride answers from one phone | 12 per hour, and 3 per line per hour |
| Ride answers from one network address | 120 per 2 hours |
| Ride answers from everyone | 5,000 per hour |
| Live bus position from one signed-in rider | 450 per hour, one every 5 seconds at most, one active trip |
| Avatar photo | 200 KB, jpeg, png or webp |
| Saved places | one each of home, work and gym per rider |

When a limit is hit the app carries on: events and answers are simply dropped. The global event cap means analytics stop counting once the whole site passes about 50,000 events in an hour (roughly 8,000 visits an hour), but nothing breaks for riders.

## What breaks first

1. Supabase egress (5 GB) if many people ride with the live screen open or upload photos.
2. Vercel data transfer (100 GB) after a viral spike of first-time installs.
3. The Supabase project pausing after a week of no traffic (the first request after a pause is slow or fails).
4. The Vercel Hobby terms: they allow non-commercial use only. Adding ads or charging would need the Pro plan.

## How to measure it

- **Real usage:** Vercel dashboard, Usage tab (data transfer, edge requests). Supabase dashboard, Reports and Usage (egress, database size, active users). Look at these weekly.
- **Load test:** `load/k6-headway.js`, run from your own computer (the build sandbox cannot reach these hosts). See the notes at the top of that file. Test a **Vercel preview** for the static part. Do not point it at your production database: the writes would fill your real analytics and burn your free egress.
