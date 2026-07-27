import { Router } from 'express';
import { db, now } from './db.js';
import * as lines from './providers/index.js';
import * as nclProvider from './providers/ncl.js';
import { pollInBackground, pollStatus } from './poller.js';

export const api = Router();

const parseJson = (s, fallback = null) => {
  try { return s == null ? fallback : JSON.parse(s); } catch { return fallback; }
};

function watchSummary(w) {
  const provider = lines.get(w.line);
  const params = parseJson(w.params_json, {});
  const itineraryCount = db
    .prepare(`SELECT COUNT(*) AS n FROM watch_itineraries WHERE watch_id = ?`).get(w.id).n;
  const recentChanges = db
    .prepare(
      `SELECT COUNT(*) AS n FROM changes c
       JOIN watch_itineraries wi ON wi.itinerary_code = c.itinerary_code AND wi.watch_id = ?
       WHERE c.detected_at > datetime('now', '-7 days') AND c.emailed_at IS NULL`
    ).get(w.id).n;
  return {
    id: w.id,
    name: w.name,
    line: w.line,
    lineLabel: provider.label,
    params,
    chips: provider.chips(params),
    active: !!w.active,
    createdAt: w.created_at,
    lastPolledAt: w.last_polled_at,
    itineraryCount,
    recentChanges,
    emailTriggers: {
      newSailings: !!w.email_new_sailings,
      itineraryChanges: !!w.email_itinerary_changes,
      priceChanges: !!w.email_price_changes,
      availabilityChanges: !!w.email_availability_changes,
    },
  };
}

// → { line, params } from a pasted URL (any supported cruise line) or from
// the NCL filter pickers.
function extractWatchSpec(body) {
  if (body.url) {
    const { provider, params } = lines.forUrl(String(body.url));
    return { line: provider.line, params };
  }
  const params = {};
  for (const key of nclProvider.SEARCH_PARAM_KEYS) {
    const v = body.params?.[key];
    if (v !== undefined && v !== null && String(v).length) params[key] = String(v);
  }
  return { line: 'ncl', params };
}

// ---- watches ----

api.get('/watches', (req, res) => {
  const rows = db.prepare(`SELECT * FROM watches ORDER BY id`).all();
  res.json(rows.map(watchSummary));
});

api.post('/watches', (req, res) => {
  let spec;
  try {
    spec = extractWatchSpec(req.body || {});
  } catch (err) {
    return res.status(400).json({ error: String(err.message) });
  }
  if (!Object.keys(spec.params).length) {
    return res.status(400).json({ error: 'No search filters found. Paste a cruise search URL with filters, or pick some.' });
  }
  const name = (req.body.name || '').trim() || lines.get(spec.line).defaultName(spec.params);
  const id = db.prepare(
    `INSERT INTO watches (name, line, params_json, created_at) VALUES (?, ?, ?, ?)`
  ).run(name, spec.line, JSON.stringify(spec.params), now()).lastInsertRowid;
  pollInBackground([Number(id)]);
  res.status(201).json(watchSummary(db.prepare(`SELECT * FROM watches WHERE id = ?`).get(id)));
});

api.put('/watches/:id', (req, res) => {
  const w = db.prepare(`SELECT * FROM watches WHERE id = ?`).get(Number(req.params.id));
  if (!w) return res.status(404).json({ error: 'Watch not found' });
  let line = w.line;
  let params = parseJson(w.params_json, {});
  if (req.body.url || req.body.params) {
    let spec;
    try {
      spec = extractWatchSpec(req.body);
    } catch (err) {
      return res.status(400).json({ error: String(err.message) });
    }
    if (!Object.keys(spec.params).length) return res.status(400).json({ error: 'No search filters found.' });
    line = spec.line;
    params = spec.params;
  }
  const name = (req.body.name ?? w.name).trim() || w.name;
  const active = req.body.active === undefined ? w.active : (req.body.active ? 1 : 0);
  const paramsChanged = JSON.stringify(params) !== w.params_json || line !== w.line;
  db.prepare(`UPDATE watches SET name=?, line=?, params_json=?, active=? WHERE id=?`)
    .run(name, line, JSON.stringify(params), active, w.id);
  if (paramsChanged) {
    // Different search → old matches no longer apply; re-seed quietly.
    db.prepare(`DELETE FROM watch_itineraries WHERE watch_id = ?`).run(w.id);
    db.prepare(`UPDATE watches SET last_polled_at = NULL WHERE id = ?`).run(w.id);
    pollInBackground([w.id]);
  }
  res.json(watchSummary(db.prepare(`SELECT * FROM watches WHERE id = ?`).get(w.id)));
});

api.delete('/watches/:id', (req, res) => {
  db.prepare(`DELETE FROM watch_itineraries WHERE watch_id = ?`).run(Number(req.params.id));
  db.prepare(`DELETE FROM watches WHERE id = ?`).run(Number(req.params.id));
  res.json({ ok: true });
});

// ---- results / itineraries / changes ----

function itineraryCard(row) {
  const provider = lines.get(row.line);
  const raw = parseJson(row.raw_json, {});
  const sailings = db.prepare(
    `SELECT * FROM sailings WHERE itinerary_code = ? ORDER BY sail_start`
  ).all(row.code);
  const activeSailings = sailings.filter((s) => !s.removed_at);
  const prices = activeSailings
    .flatMap((s) => Object.values(parseJson(s.pricing_json, {})))
    .filter((p) => p.status === 'AVAILABLE' && p.combinedPrice != null)
    .map((p) => p.combinedPrice);
  return {
    code: row.code,
    line: row.line,
    lineLabel: provider.label,
    title: row.title,
    ship: row.ship_title,
    embPort: row.emb_port,
    disembPort: row.disemb_port,
    ports: parseJson(row.ports_json, []),
    durationDays: row.duration_days,
    durationUnit: ['celebrity', 'virgin'].includes(row.line) ? 'night' : 'day',
    image: row.image,
    nclUrl: provider.itineraryUrl(row),
    deals: (raw.deals || []).map((d) => d.title),
    firstSeen: row.first_seen,
    lastSeen: row.last_seen,
    sailingCount: activeSailings.length,
    fromPrice: prices.length ? Math.min(...prices) : null,
    sailings: sailings.map((s) => ({
      sailingId: s.sailing_id,
      sailStart: s.sail_start,
      sailEnd: s.sail_end,
      firstSeen: s.first_seen,
      removedAt: s.removed_at,
      pricing: parseJson(s.pricing_json, {}),
    })),
  };
}

api.get('/watches/:id/results', (req, res) => {
  const w = db.prepare(`SELECT * FROM watches WHERE id = ?`).get(Number(req.params.id));
  if (!w) return res.status(404).json({ error: 'Watch not found' });
  const rows = db.prepare(
    `SELECT i.* FROM itineraries i
     JOIN watch_itineraries wi ON wi.itinerary_code = i.code
     WHERE wi.watch_id = ? ORDER BY i.duration_days, i.title`
  ).all(w.id);
  res.json({ watch: watchSummary(w), itineraries: rows.map(itineraryCard) });
});

api.get('/itineraries/:code', (req, res) => {
  const row = db.prepare(`SELECT * FROM itineraries WHERE code = ?`).get(req.params.code);
  if (!row) return res.status(404).json({ error: 'Itinerary not found' });
  const changes = db.prepare(
    `SELECT * FROM changes WHERE itinerary_code = ? ORDER BY detected_at DESC, id DESC LIMIT 200`
  ).all(row.code);
  const watches = db.prepare(
    `SELECT w.id, w.name FROM watches w
     JOIN watch_itineraries wi ON wi.watch_id = w.id WHERE wi.itinerary_code = ?`
  ).all(row.code);
  res.json({
    ...itineraryCard(row),
    watches,
    changes: changes.map((c) => ({
      id: c.id,
      type: c.change_type,
      sailingId: c.sailing_id,
      old: parseJson(c.old_json),
      new: parseJson(c.new_json),
      detectedAt: c.detected_at,
      baseline: !!c.emailed_at,
    })),
  });
});

// Legacy rows (pre-provider refactor) stored NCL's raw events shape.
function legacyDisplayDay(d) {
  const ev = (d.events || [])[0] || {};
  const stripHtml = (str) => String(str || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    day: d.day,
    date: ev.date ?? null,
    type: ev.eventType ?? null,
    title: ev.title ?? null,
    schedule: ev.portInfo?.dailySchedule ?? null,
    tender: ev.portInfo?.isTender ?? false,
    overnight: ev.portInfo?.isOverNight ?? false,
    embark: ev.portInfo?.isEmbarkation ?? false,
    disembark: ev.portInfo?.isDisembarkation ?? false,
    description: stripHtml(ev.description),
    image: ev.images?.[0]?.path ? 'https://www.ncl.com' + ev.images[0].path : null,
  };
}

api.get('/sailings/:id', (req, res) => {
  const s = db.prepare(`SELECT * FROM sailings WHERE sailing_id = ?`).get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Sailing not found' });
  const it = db.prepare(`SELECT * FROM itineraries WHERE code = ?`).get(s.itinerary_code);
  const provider = lines.get(it?.line ?? 'ncl');
  const stored = parseJson(s.events_json, []);
  const days = stored.map((d) => (d.events ? legacyDisplayDay(d) : d));
  const changes = db.prepare(
    `SELECT * FROM changes WHERE sailing_id = ? ORDER BY detected_at DESC, id DESC LIMIT 200`
  ).all(s.sailing_id);
  res.json({
    sailingId: s.sailing_id,
    itineraryCode: s.itinerary_code,
    itineraryTitle: it?.title ?? s.itinerary_code,
    line: it?.line ?? 'ncl',
    lineLabel: provider.label,
    ship: it?.ship_title ?? null,
    nclUrl: it ? provider.itineraryUrl(it) : null,
    sailStart: s.sail_start,
    sailEnd: s.sail_end,
    firstSeen: s.first_seen,
    removedAt: s.removed_at,
    pricing: parseJson(s.pricing_json, {}),
    daysFetchedAt: s.events_fetched_at,
    days,
    changes: changes.map((c) => ({
      id: c.id,
      type: c.change_type,
      old: parseJson(c.old_json),
      new: parseJson(c.new_json),
      detectedAt: c.detected_at,
      baseline: !!c.emailed_at,
    })),
  });
});

api.get('/changes', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  const rows = db.prepare(
    `SELECT c.*, i.title AS itinerary_title, i.ship_title, s.sail_start
     FROM changes c
     LEFT JOIN itineraries i ON i.code = c.itinerary_code
     LEFT JOIN sailings s ON s.sailing_id = c.sailing_id
     WHERE c.emailed_at IS NULL OR ? = 1
     ORDER BY c.detected_at DESC, c.id DESC LIMIT ?`
  ).all(req.query.includeBaseline === '1' ? 1 : 0, limit);
  res.json(rows.map((c) => ({
    id: c.id,
    type: c.change_type,
    itineraryCode: c.itinerary_code,
    itineraryTitle: c.itinerary_title,
    ship: c.ship_title,
    sailingId: c.sailing_id,
    sailStart: c.sail_start,
    old: parseJson(c.old_json),
    new: parseJson(c.new_json),
    detectedAt: c.detected_at,
    baseline: !!c.emailed_at,
  })));
});

// ---- polling / NCL passthrough ----

api.post('/poll', async (req, res) => {
  const status = pollStatus();
  if (status.running) return res.status(409).json({ error: 'A poll is already running', ...status });
  pollInBackground(req.body?.watchId ? [Number(req.body.watchId)] : null);
  res.json({ started: true });
});

api.get('/status', (req, res) => res.json(pollStatus()));

let filtersCache = { at: 0, data: null };
api.get('/ncl/filters', async (req, res) => {
  try {
    if (!filtersCache.data || Date.now() - filtersCache.at > 60 * 60 * 1000) {
      filtersCache = { at: Date.now(), data: await nclProvider.filterOptions() };
    }
    const dims = {};
    for (const key of ['destinations', 'embPorts', 'ports', 'ships', 'durations', 'dates', 'stateroomTypes']) {
      const f = filtersCache.data?.[key];
      if (!f?.options) continue;
      dims[key] = {
        title: f.title || key,
        options: f.options
          .filter((o) => o.isAvailable !== false)
          .map((o) => ({ code: o.code, title: o.title, count: o.count })),
      };
    }
    res.json(dims);
  } catch (err) {
    res.status(502).json({ error: `Could not load NCL filter options: ${err.message}` });
  }
});
