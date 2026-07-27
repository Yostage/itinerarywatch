# ItineraryWatch

A self-hosted watcher for cruise searches across **Norwegian, Celebrity,
Viking, and Virgin Voyages**. Save the cruise searches you care about;
ItineraryWatch polls each line's (unofficial) web API, keeps every matching
itinerary and sailing in SQLite, and records a change history: new or removed
sailings, price and availability moves per cabin category, itinerary route
edits, and **day-by-day mutations** (a port swapped for a sea day, in-port
hours shifted, a stop turned into a tender port).

Built for personal use on a home machine — NCL's endpoints answer plain HTTP
from residential IPs but block datacenter IPs, so run it where you live.

## Features

- **Watches** — create one by pasting a search URL from ncl.com,
  celebritycruises.com, or virginvoyages.com (a Viking cruise's own page
  works too), or by picking from NCL's live filter options.
- **Browse** — mobile-first web UI: itinerary cards with per-cabin price
  tables for every sailing date, and a day-by-day view per sailing with
  ports, hours, and scenic days.
- **Change history** — every detected mutation is stored with old → new
  values and shown in per-sailing, per-itinerary, and global feeds. The
  first poll of a watch seeds silently (no baseline flood).
- **On-demand polling** — "Poll now" in the UI; a scheduled poller and email
  digests are planned (see roadmap in the plan).

## Run it

Requires Node.js 24+ (uses the built-in `node:sqlite`). Windows, macOS, and
Linux all work; only dependency is Express.

```
npm install
npm start        # http://localhost:3000  (listens on 0.0.0.0 for LAN phones)
```

Data lives in `data/itinerarywatch.db` (gitignored).

## How it works

| Piece | File | Notes |
|---|---|---|
| Cruise-line providers | `src/providers/` | One module per line (NCL, Celebrity, Viking, Virgin) behind a common interface; each returns a normalized itinerary/sailing/day tree. Shared pooled HTTP in `src/http.js` (6 in flight). |
| Poller + differ | `src/poller.js`, `src/differ.js` | Normalized snapshots diffed on every poll → typed change rows. |
| Storage | `src/db.js` | SQLite via `node:sqlite`; watches, itineraries, sailings, changes, poll runs. |
| API + UI | `src/routes.js`, `public/` | Express JSON API; vanilla no-build frontend. |

## Caveats

- NCL's API is unofficial and can change or disappear without notice.
- Prices are quoted for 2 guests, as on NCL's own booking flow.
- Not affiliated with Norwegian Cruise Line. Be polite: keep polling
  infrequent; this is a personal shopping tool, not a scraper farm.
