import type { DatabaseSync } from 'node:sqlite';

/** Réglages du bot entier, choisis par le développeur, et signe de vie du bot. */
export interface AppState {
  paused: boolean;
  activity: string;
  presence: 'online' | 'idle' | 'dnd' | 'invisible';
  heartbeat: { at: number; ping: number; startedAt: number } | null;
  /** Changer cette valeur demande au bot de réenregistrer toutes ses commandes. */
  resync: number;
  /** Dernière fois qu'un autre Murmure a répondu à notre place. */
  duplicateAt: number | null;
  commands: { at: number; guilds: number; failed: number } | null;
}
export const PRESENCES = ['online', 'idle', 'dnd', 'invisible'] as const;
const EMPTY: AppState = { paused: false, activity: '', presence: 'online', heartbeat: null, resync: 0, commands: null, duplicateAt: null };
/** Portée des blocages valables sur tous les serveurs. */
export const EVERYWHERE = '*';

export function getState(db: DatabaseSync): AppState {
  const rows = db.prepare('SELECT key, json FROM app_state').all();
  return { ...EMPTY, ...Object.fromEntries(rows.map((r) => [String(r.key), JSON.parse(String(r.json))])) };
}
export function setState(db: DatabaseSync, patch: Partial<AppState>): void {
  const save = db.prepare('INSERT INTO app_state VALUES (?, ?) ON CONFLICT DO UPDATE SET json = excluded.json');
  for (const [key, value] of Object.entries(patch)) save.run(key, JSON.stringify(value));
}
