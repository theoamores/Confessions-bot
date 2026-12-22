import type { DatabaseSync } from 'node:sqlite';

export interface NewBlock { fingerprint: string; userId?: string; entryNumber?: number; reason?: string; expiresAt?: number }
export interface BlockView { id: number; label: string; reason: string | null; expiresAt: number | null }

export function addBlock(db: DatabaseSync, guildId: string, block: NewBlock, now = Date.now()): void {
  // Un membre déjà bloqué garde son libellé d'origine : le changer relierait une confession à son auteur.
  db.prepare(`INSERT INTO blocks (guild_id, author_print, user_id, entry_number, reason, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, author_print) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at`)
    .run(guildId, block.fingerprint, block.entryNumber === undefined ? (block.userId ?? null) : null, block.entryNumber ?? null, block.reason ?? null, block.expiresAt ?? null, now);
}

export function isBlocked(db: DatabaseSync, guildId: string, fingerprint: string, now = Date.now()): boolean {
  return db.prepare('SELECT 1 FROM blocks WHERE guild_id = ? AND author_print = ? AND (expires_at IS NULL OR expires_at > ?)').get(guildId, fingerprint, now) !== undefined;
}

export function removeBlock(db: DatabaseSync, guildId: string, target: { id: number } | { fingerprint: string }): boolean {
  const result = 'id' in target
    ? db.prepare('DELETE FROM blocks WHERE guild_id = ? AND id = ?').run(guildId, target.id)
    : db.prepare('DELETE FROM blocks WHERE guild_id = ? AND author_print = ?').run(guildId, target.fingerprint);
  return Number(result.changes) > 0;
}

export function clearBlocks(db: DatabaseSync, guildId: string): number {
  return Number(db.prepare('DELETE FROM blocks WHERE guild_id = ?').run(guildId).changes);
}

export function listBlocks(db: DatabaseSync, guildId: string, now = Date.now()): BlockView[] {
  return db.prepare('SELECT id, user_id, entry_number, reason, expires_at FROM blocks WHERE guild_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY id').all(guildId, now).map((row) => ({
    id: Number(row.id),
    label: row.entry_number === null ? `<@${row.user_id}>` : `Murmure n° ${row.entry_number}`,
    reason: row.reason === null ? null : String(row.reason),
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
  }));
}
