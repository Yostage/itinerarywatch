import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
mkdirSync(path.join(root, 'data'), { recursive: true });

export const db = new DatabaseSync(path.join(root, 'data', 'itinerarywatch.db'));

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS watches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    params_json TEXT NOT NULL,
    email_new_sailings INTEGER NOT NULL DEFAULT 1,
    email_itinerary_changes INTEGER NOT NULL DEFAULT 1,
    email_price_changes INTEGER NOT NULL DEFAULT 0,
    email_availability_changes INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    last_polled_at TEXT
  );

  CREATE TABLE IF NOT EXISTS itineraries (
    code TEXT PRIMARY KEY,
    package_id TEXT,
    title TEXT,
    ship_code TEXT,
    ship_title TEXT,
    emb_port TEXT,
    disemb_port TEXT,
    ports_json TEXT,
    duration_days INTEGER,
    image TEXT,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    sailings_fetched_at TEXT,
    snapshot_json TEXT,
    raw_json TEXT
  );

  CREATE TABLE IF NOT EXISTS sailings (
    sailing_id TEXT PRIMARY KEY,
    itinerary_code TEXT NOT NULL,
    package_id TEXT,
    sail_start TEXT,
    sail_end TEXT,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    removed_at TEXT,
    pricing_json TEXT
  );

  CREATE TABLE IF NOT EXISTS watch_itineraries (
    watch_id INTEGER NOT NULL,
    itinerary_code TEXT NOT NULL,
    first_matched TEXT NOT NULL,
    last_matched TEXT NOT NULL,
    PRIMARY KEY (watch_id, itinerary_code)
  );

  CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    itinerary_code TEXT,
    sailing_id TEXT,
    change_type TEXT NOT NULL,
    old_json TEXT,
    new_json TEXT,
    detected_at TEXT NOT NULL,
    emailed_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_changes_detected ON changes (detected_at DESC);
  CREATE INDEX IF NOT EXISTS idx_changes_itinerary ON changes (itinerary_code);
  CREATE INDEX IF NOT EXISTS idx_sailings_itinerary ON sailings (itinerary_code);

  CREATE TABLE IF NOT EXISTS price_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sailing_id TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    pricing_json TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_snapshots_sailing ON price_snapshots (sailing_id, captured_at);

  CREATE TABLE IF NOT EXISTS poll_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    status TEXT NOT NULL,
    error TEXT,
    watches_polled INTEGER DEFAULT 0,
    changes_found INTEGER DEFAULT 0
  );
`);

// Additive migrations for existing databases.
for (const ddl of [
  `ALTER TABLE sailings ADD COLUMN days_json TEXT`,
  `ALTER TABLE sailings ADD COLUMN events_json TEXT`,
  `ALTER TABLE sailings ADD COLUMN events_fetched_at TEXT`,
  `ALTER TABLE watches ADD COLUMN line TEXT NOT NULL DEFAULT 'ncl'`,
  `ALTER TABLE itineraries ADD COLUMN line TEXT NOT NULL DEFAULT 'ncl'`,
]) {
  try { db.exec(ddl); } catch { /* column already exists */ }
}

export const now = () => new Date().toISOString();

// A server restart mid-poll leaves a run stuck at 'running' — close it out.
db.prepare(
  `UPDATE poll_runs SET status='failed', finished_at=?, error='interrupted by server restart'
   WHERE finished_at IS NULL`
).run(now());
