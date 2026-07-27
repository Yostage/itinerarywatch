import { db, now } from './db.js';
import * as ncl from './ncl.js';
import {
  normalizeItinerary, diffItinerary, normalizePricing, diffPricing,
  normalizeDays, diffDays,
} from './differ.js';

// One poll at a time; status is exposed to the UI so it can show progress.
let current = null;

export function pollStatus() {
  const lastRun = db
    .prepare(`SELECT * FROM poll_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`)
    .get();
  return { running: !!current, progress: current?.message ?? null, lastRun: lastRun ?? null };
}

function recordChange(itineraryCode, sailingId, type, oldVal, newVal, seeded = false) {
  db.prepare(
    `INSERT INTO changes (itinerary_code, sailing_id, change_type, old_json, new_json, detected_at, emailed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    itineraryCode,
    sailingId,
    type,
    oldVal == null ? null : JSON.stringify(oldVal),
    newVal == null ? null : JSON.stringify(newVal),
    now(),
    // Baseline rows from a watch's first poll are marked pre-emailed so a
    // future emailer never floods on seed data.
    seeded ? now() : null
  );
}

// Fetch and diff one sailing's day-by-day plan. Baseline (first fetch) stores
// silently; afterwards each mutated day becomes a DAY_CHANGED row.
async function processSailingDays(itineraryCode, sailingId, packageId, baseline, counters) {
  if (!packageId) return;
  let events;
  try {
    events = await ncl.events(itineraryCode, packageId);
  } catch (err) {
    console.error(`[poll] day plan failed for sailing ${sailingId} (${itineraryCode}):`, err.message);
    return;
  }
  const days = normalizeDays(events);
  const prev = db.prepare(`SELECT days_json FROM sailings WHERE sailing_id = ?`).get(sailingId);
  const prevDays = prev?.days_json ? JSON.parse(prev.days_json) : null;
  if (prevDays) {
    for (const d of diffDays(prevDays, days)) {
      recordChange(itineraryCode, sailingId, 'DAY_CHANGED', d.old, d.new, baseline);
      if (!baseline) counters.changes++;
    }
  }
  db.prepare(`UPDATE sailings SET days_json=?, events_json=?, events_fetched_at=? WHERE sailing_id=?`)
    .run(JSON.stringify(days), JSON.stringify(events), now(), sailingId);
}

async function processItinerary(raw, seeded, counters) {
  const code = raw.code;
  const ts = now();
  const snap = normalizeItinerary(raw);
  const existing = db.prepare(`SELECT * FROM itineraries WHERE code = ?`).get(code);

  if (!existing) {
    db.prepare(
      `INSERT INTO itineraries (code, package_id, title, ship_code, ship_title, emb_port, disemb_port,
         ports_json, duration_days, image, first_seen, last_seen, snapshot_json, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      code, raw.packageId ?? null, snap.title, raw.ship?.code ?? null, snap.ship,
      snap.embPort, snap.disembPort, JSON.stringify(snap.ports), snap.durationDays,
      raw.image?.src ?? null, ts, ts, JSON.stringify(snap), JSON.stringify(raw)
    );
    recordChange(code, null, 'NEW_ITINERARY', null, snap, seeded);
    if (!seeded) counters.changes++;
  } else {
    const diff = diffItinerary(JSON.parse(existing.snapshot_json || 'null'), snap);
    if (diff) {
      recordChange(code, null, 'ITINERARY_CHANGED', diff.old, diff.new);
      counters.changes++;
    }
    db.prepare(
      `UPDATE itineraries SET package_id=?, title=?, ship_code=?, ship_title=?, emb_port=?, disemb_port=?,
         ports_json=?, duration_days=?, image=?, last_seen=?, snapshot_json=?, raw_json=? WHERE code=?`
    ).run(
      raw.packageId ?? null, snap.title, raw.ship?.code ?? null, snap.ship,
      snap.embPort, snap.disembPort, JSON.stringify(snap.ports), snap.durationDays,
      raw.image?.src ?? null, ts, JSON.stringify(snap), JSON.stringify(raw), code
    );
  }

  // Sailings: the first fetch for an itinerary is baseline; afterwards new
  // sailingIds are NEW_SAILING and per-category price/status moves are diffed.
  const hadSailings = !!existing?.sailings_fetched_at;
  const resp = await ncl.sailings(code);
  const seen = new Set();
  const results = (resp.results || []).filter((r) => r.sailing?.sailingId);
  const dayJobs = [];
  for (const result of results) {
    const s = result.sailing;
    seen.add(s.sailingId);
    const pricing = normalizePricing(result.stateroomTypesPricing);
    const prev = db.prepare(`SELECT * FROM sailings WHERE sailing_id = ?`).get(s.sailingId);
    if (!prev) {
      db.prepare(
        `INSERT INTO sailings (sailing_id, itinerary_code, package_id, sail_start, sail_end,
           first_seen, last_seen, pricing_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(s.sailingId, code, s.packageId ?? null, s.sailStartDate ?? null, s.sailEndDate ?? null,
        ts, ts, JSON.stringify(pricing));
      const isBaseline = seeded || !hadSailings;
      recordChange(code, s.sailingId, 'NEW_SAILING',
        null, { sailStart: s.sailStartDate, sailEnd: s.sailEndDate, pricing }, isBaseline);
      if (!isBaseline) counters.changes++;
    } else {
      for (const d of diffPricing(JSON.parse(prev.pricing_json || '{}'), pricing)) {
        recordChange(code, s.sailingId, d.type, { category: d.category, ...d.old }, { category: d.category, ...d.new });
        counters.changes++;
      }
      db.prepare(
        `UPDATE sailings SET last_seen=?, removed_at=NULL, pricing_json=?, sail_start=?, sail_end=? WHERE sailing_id=?`
      ).run(ts, JSON.stringify(pricing), s.sailStartDate ?? null, s.sailEndDate ?? null, s.sailingId);
    }
    dayJobs.push({ sailingId: s.sailingId, packageId: s.packageId ?? null });
  }
  // Day plans fetch concurrently; ncl.js caps total in-flight requests.
  let done = 0;
  await Promise.all(dayJobs.map(async (j) => {
    await processSailingDays(code, j.sailingId, j.packageId, seeded, counters);
    done++;
    if (current) current.message = `${code}: day plans ${done}/${dayJobs.length}…`;
  }));
  const active = db.prepare(
    `SELECT sailing_id, sail_start, sail_end FROM sailings WHERE itinerary_code = ? AND removed_at IS NULL`
  ).all(code);
  for (const prev of active) {
    if (!seen.has(prev.sailing_id)) {
      db.prepare(`UPDATE sailings SET removed_at = ? WHERE sailing_id = ?`).run(ts, prev.sailing_id);
      recordChange(code, prev.sailing_id, 'SAILING_REMOVED',
        { sailStart: prev.sail_start, sailEnd: prev.sail_end }, null, seeded || !hadSailings);
      if (!(seeded || !hadSailings)) counters.changes++;
    }
  }
  db.prepare(`UPDATE itineraries SET sailings_fetched_at = ? WHERE code = ?`).run(ts, code);
}

export async function pollWatches(watchIds = null) {
  if (current) return { alreadyRunning: true };
  current = { startedAt: now(), message: 'Starting…' };
  const runId = db
    .prepare(`INSERT INTO poll_runs (started_at, status) VALUES (?, 'running')`)
    .run(now()).lastInsertRowid;
  const counters = { changes: 0, watches: 0 };
  try {
    let watches = db.prepare(`SELECT * FROM watches WHERE active = 1 ORDER BY id`).all();
    if (watchIds) watches = watches.filter((w) => watchIds.includes(w.id));

    // itinerary code → { raw, seeded }; seeded only if EVERY watch that matched
    // it this cycle is on its first poll and the itinerary is new to the DB.
    const matched = new Map();

    for (const watch of watches) {
      current.message = `Searching NCL for “${watch.name}”…`;
      const isFirstPoll = !watch.last_polled_at;
      const { itineraries } = await ncl.searchAll(JSON.parse(watch.params_json));
      const ts = now();
      const prevCodes = new Set(
        db.prepare(`SELECT itinerary_code FROM watch_itineraries WHERE watch_id = ?`)
          .all(watch.id).map((r) => r.itinerary_code)
      );
      const currentCodes = new Set();
      for (const raw of itineraries) {
        if (!raw.code) continue;
        currentCodes.add(raw.code);
        const entry = matched.get(raw.code);
        if (entry) entry.seeded = entry.seeded && isFirstPoll;
        else matched.set(raw.code, { raw, seeded: isFirstPoll });
        db.prepare(
          `INSERT INTO watch_itineraries (watch_id, itinerary_code, first_matched, last_matched)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (watch_id, itinerary_code) DO UPDATE SET last_matched = excluded.last_matched`
        ).run(watch.id, raw.code, ts, ts);
      }
      for (const gone of prevCodes) {
        if (currentCodes.has(gone)) continue;
        db.prepare(`DELETE FROM watch_itineraries WHERE watch_id = ? AND itinerary_code = ?`)
          .run(watch.id, gone);
        const stillWatched = db
          .prepare(`SELECT COUNT(*) AS n FROM watch_itineraries WHERE itinerary_code = ?`)
          .get(gone).n;
        if (!stillWatched) {
          const it = db.prepare(`SELECT title FROM itineraries WHERE code = ?`).get(gone);
          recordChange(gone, null, 'ITINERARY_UNLISTED', { title: it?.title ?? gone }, null);
          counters.changes++;
        }
      }
      db.prepare(`UPDATE watches SET last_polled_at = ? WHERE id = ?`).run(now(), watch.id);
      counters.watches++;
    }

    let finished = 0;
    await Promise.all([...matched.values()].map(async ({ raw, seeded }) => {
      await processItinerary(raw, seeded, counters);
      finished++;
      if (current) current.message = `Processed ${finished}/${matched.size} itineraries…`;
    }));

    db.prepare(
      `UPDATE poll_runs SET finished_at=?, status='ok', watches_polled=?, changes_found=? WHERE id=?`
    ).run(now(), counters.watches, counters.changes, runId);
    return { ok: true, ...counters };
  } catch (err) {
    db.prepare(
      `UPDATE poll_runs SET finished_at=?, status='failed', error=?, watches_polled=?, changes_found=? WHERE id=?`
    ).run(now(), String(err?.message ?? err), counters.watches, counters.changes, runId);
    console.error('[poll] failed:', err);
    return { ok: false, error: String(err?.message ?? err) };
  } finally {
    current = null;
  }
}

export function pollInBackground(watchIds = null) {
  setImmediate(() => pollWatches(watchIds));
}
