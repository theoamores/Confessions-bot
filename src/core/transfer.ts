import type { DatabaseSync } from 'node:sqlite';
import { validateFilter } from './filter.ts';
import { getSettings, saveSettings, SettingsError, type GuildSettings } from './settings.ts';

/** Jamais exportés ni importés : adresse secrète et liste de personnes. */
const PRIVATE: (keyof GuildSettings)[] = ['logWebhookSealed', 'exemptUsers'];
const publicOnly = (raw: object) => Object.fromEntries(Object.entries(raw).filter(([k]) => !PRIVATE.includes(k as keyof GuildSettings)));

export function checkPatterns(patch: Partial<GuildSettings>): void {
  const bad = Array.isArray(patch.filterPatterns) ? validateFilter(patch.filterPatterns)[0] : undefined;
  if (bad) throw new SettingsError('filterPatterns', `ligne ${bad.line}, ${bad.message}`);
}
export const exportSettings = (db: DatabaseSync, guildId: string) => publicOnly(getSettings(db, guildId));
/** Lève SyntaxError si le texte n'est pas un export, SettingsError si une valeur est refusée. */
export function importSettings(db: DatabaseSync, guildId: string, json: string, actorId: string): GuildSettings {
  const raw: unknown = JSON.parse(json);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError('export');
  const patch = publicOnly(raw) as Partial<GuildSettings>;
  checkPatterns(patch);
  return saveSettings(db, guildId, patch, actorId);
}
