import { db, now } from './db.js';
import * as lines from './providers/index.js';
import { itinerarySnapshot, diffItinerary, diffPricing, diffDays } from './differ.js';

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

// Diff one provider-normalized itinerary (with embedded sailings) against
// stored state. `seeded` = every watch that matched it is on its first poll.
function processItinerary(it, lineCode, seeded, counters) {
  const ts = now();
  const snap = itinerarySnapshot(it);
  const existing = db.prepare(`SELECT * FROM itineraries WHERE code = ?`).get(it.code);

  if (!existing) {
    db.prepare(
      `INSERT INTO itineraries (code, line, package_id, title, ship_code, ship_title, emb_port, disemb_port,
         ports_json, duration_days, image, first_seen, last_seen, snapshot_json, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      it.code, lineCode, it.packageId, snap.title, it.shipCode, snap.ship,
      snap.embPort, snap.disembPort, JSON.stringify(snap.ports), snap.durationDays,
      it.image, ts, ts, JSON.stringify(snap), JSON.stringify(it.raw)
    );
    recordChange(it.code, null, 'NEW_ITINERARY', null, snap, seeded);
    if (!seeded) counters.changes++;
  } else {
    const diff = diffItinerary(JSON.parse(existing.snapshot_json || 'null'), snap);
    if (diff) {
      recordChange(it.code, null, 'ITINERARY_CHANGED', diff.old, diff.new);
      counters.changes++;
    }
    db.prepare(
      `UPDATE itineraries SET line=?, package_id=?, title=?, ship_code=?, ship_title=?, emb_port=?, disemb_port=?,
         ports_json=?, duration_days=?, image=?, last_seen=?, snapshot_json=?, raw_json=? WHERE code=?`
    ).run(
      lineCode, it.packageId, snap.title, it.shipCode, snap.ship,
      snap.embPort, snap.disembPort, JSON.stringify(snap.ports), snap.durationDays,
      it.image, ts, JSON.stringify(snap), JSON.stringify(it.raw), it.code
    );
  }

  const hadSailings = !!existing?.sailings_fetched_at;
  const seen = new Set();
  for (const s of it.sailings) {
    seen.add(s.sailingId);
    db.prepare(`INSERT INTO price_snapshots (sailing_id, captured_at, pricing_json) VALUES (?, ?, ?)`)
      .run(s.sailingId, ts, JSON.stringify(s.pricing));
    const prev = db.prepare(`SELECT * FROM sailings WHERE sailing_id = ?`).get(s.sailingId);
    if (!prev) {
      db.prepare(
        `INSERT INTO sailings (sailing_id, itinerary_code, package_id, sail_start, sail_end,
           first_seen, last_seen, pricing_json, days_json, events_json, events_fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        s.sailingId, it.code, s.packageId, s.sailStart, s.sailEnd, ts, ts,
        JSON.stringify(s.pricing),
        s.days ? JSON.stringify(s.days) : null,
        s.displayDays ? JSON.stringify(s.displayDays) : null,
        s.days ? ts : null
      );
      const isBaseline = seeded || !hadSailings;
      recordChange(it.code, s.sailingId, 'NEW_SAILING',
        null, { sailStart: s.sailStart, sailEnd: s.sailEnd, pricing: s.pricing }, isBaseline);
      if (!isBaseline) counters.changes++;
    } else {
      for (const d of diffPricing(JSON.parse(prev.pricing_json || '{}'), s.pricing)) {
        recordChange(it.code, s.sailingId, d.type, { category: d.category, ...d.old }, { category: d.category, ...d.new });
        counters.changes++;
      }
      if (s.days && prev.days_json) {
        for (const d of diffDays(JSON.parse(prev.days_json), s.days)) {
          recordChange(it.code, s.sailingId, 'DAY_CHANGED', d.old, d.new, seeded);
          if (!seeded) counters.changes++;
        }
      }
      db.prepare(
        `UPDATE sailings SET last_seen=?, removed_at=NULL, pricing_json=?, sail_start=?, sail_end=?,
           days_json=COALESCE(?, days_json), events_json=COALESCE(?, events_json),
           events_fetched_at=COALESCE(?, events_fetched_at)
         WHERE sailing_id=?`
      ).run(ts, JSON.stringify(s.pricing), s.sailStart, s.sailEnd,
        s.days ? JSON.stringify(s.days) : null,
        s.displayDays ? JSON.stringify(s.displayDays) : null,
        s.days ? ts : null,
        s.sailingId);
    }
  }
  const active = db.prepare(
    `SELECT sailing_id, sail_start, sail_end FROM sailings WHERE itinerary_code = ? AND removed_at IS NULL`
  ).all(it.code);
  for (const prev of active) {
    if (!seen.has(prev.sailing_id)) {
      db.prepare(`UPDATE sailings SET removed_at = ? WHERE sailing_id = ?`).run(ts, prev.sailing_id);
      recordChange(it.code, prev.sailing_id, 'SAILING_REMOVED',
        { sailStart: prev.sail_start, sailEnd: prev.sail_end }, null, seeded || !hadSailings);
      if (!(seeded || !hadSailings)) counters.changes++;
    }
  }
  db.prepare(`UPDATE itineraries SET sailings_fetched_at = ? WHERE code = ?`).run(ts, it.code);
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

    // itinerary code → { it, line, seeded }; seeded stays true only if every
    // watch that matched it this cycle is on its first poll.
    const matched = new Map();

    await Promise.all(watches.map(async (watch) => {
      const provider = lines.get(watch.line);
      const isFirstPoll = !watch.last_polled_at;
      const itineraries = await provider.fetchWatch(
        JSON.parse(watch.params_json),
        (msg) => { if (current) current.message = `${watch.name}: ${msg}`; }
      );
      const ts = now();
      const prevCodes = new Set(
        db.prepare(`SELECT itinerary_code FROM watch_itineraries WHERE watch_id = ?`)
          .all(watch.id).map((r) => r.itinerary_code)
      );
      const currentCodes = new Set();
      for (const it of itineraries) {
        currentCodes.add(it.code);
        const entry = matched.get(it.code);
        if (entry) entry.seeded = entry.seeded && isFirstPoll;
        else matched.set(it.code, { it, line: watch.line, seeded: isFirstPoll });
        db.prepare(
          `INSERT INTO watch_itineraries (watch_id, itinerary_code, first_matched, last_matched)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (watch_id, itinerary_code) DO UPDATE SET last_matched = excluded.last_matched`
        ).run(watch.id, it.code, ts, ts);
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
    }));

    let finished = 0;
    for (const { it, line, seeded } of matched.values()) {
      processItinerary(it, line, seeded, counters);
      finished++;
      if (current) current.message = `Recording ${finished}/${matched.size} itineraries…`;
    }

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
