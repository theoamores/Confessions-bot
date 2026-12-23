import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';

/** SQLite intégré à Node s'il existe (22.13 et plus), sinon better-sqlite3, qui s'utilise de la même façon ici. */
function connect(path: string): DatabaseSync {
  const load = createRequire(import.meta.url);
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  if (major > 22 || (major === 22 && minor >= 13)) return new (load('node:sqlite') as typeof import('node:sqlite')).DatabaseSync(path);
  try {
    return new (load('better-sqlite3') as new (path: string) => DatabaseSync)(path);
  } catch (error) {
    throw new Error(`better-sqlite3 ne se charge pas (${(error as { code?: string }).code ?? (error as Error).name}). Supprime node_modules, puis relance « npm install » avec cette version de Node.`);
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  guild_id TEXT NOT NULL, channel_id TEXT NOT NULL DEFAULT '', json TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);
CREATE TABLE IF NOT EXISTS settings_history (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
  actor_id TEXT NOT NULL, fields TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS counters (guild_id TEXT PRIMARY KEY, last INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, number INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('confession', 'reply', 'poll')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'publishing', 'published', 'rejected', 'removed')),
  channel_id TEXT NOT NULL, message_id TEXT, thread_id TEXT, parent_id INTEGER,
  author_sealed TEXT NOT NULL, author_print TEXT NOT NULL, body_sealed TEXT, created_at INTEGER NOT NULL,
  identified INTEGER NOT NULL DEFAULT 0,
  UNIQUE (guild_id, number)
);
CREATE INDEX IF NOT EXISTS entries_message ON entries (message_id);
CREATE INDEX IF NOT EXISTS entries_author ON entries (guild_id, author_print, created_at);
CREATE TABLE IF NOT EXISTS polls (
  entry_id INTEGER PRIMARY KEY, choices TEXT NOT NULL, multiple INTEGER NOT NULL, hidden INTEGER NOT NULL,
  closes_at INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS votes (
  entry_id INTEGER NOT NULL, voter_print TEXT NOT NULL, choice INTEGER NOT NULL, PRIMARY KEY (entry_id, voter_print, choice)
);
CREATE TABLE IF NOT EXISTS prompts (channel_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, author_print TEXT NOT NULL,
  user_id TEXT, entry_number INTEGER, reason TEXT, expires_at INTEGER, created_at INTEGER NOT NULL,
  UNIQUE (guild_id, author_print)
);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('report', 'appeal')),
  entry_id INTEGER, author_print TEXT NOT NULL, body_sealed TEXT, status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS notice_off (author_print TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS deliveries (
  guild_id TEXT NOT NULL, target TEXT NOT NULL, error TEXT, at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, target)
);`;

export function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = connect(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  // Bases créées avant l'arrivée de /lock.
  if (!db.prepare('PRAGMA table_info(entries)').all().some((c) => c.name === 'locked')) db.exec('ALTER TABLE entries ADD COLUMN locked INTEGER NOT NULL DEFAULT 0');
  return db;
}
