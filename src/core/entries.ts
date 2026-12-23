import type { DatabaseSync } from 'node:sqlite';
import type { Vault } from './crypto.ts';

export type EntryKind = 'confession' | 'reply' | 'poll';
export type EntryStatus = 'pending' | 'publishing' | 'published' | 'rejected' | 'removed';
export interface Attachment { url: string; name: string }
export interface PollBody { choices: string[]; hours: number; multiple: boolean; hidden: boolean }
export interface EntryBody { text: string; files: Attachment[]; poll?: PollBody }
export interface Entry {
  id: number; guildId: string; number: number | null; kind: EntryKind; status: EntryStatus;
  channelId: string; messageId: string | null; threadId: string | null; parentId: number | null; authorPrint: string;
  /** Le membre a été averti, avant l'envoi, que le staff verrait son identité. */
  identified: boolean;
  locked: boolean;
}
export interface NewEntry { guildId: string; channelId: string; kind: EntryKind; authorId: string; parentId?: number; identified?: boolean }

const toEntry = (r: Record<string, unknown>): Entry => ({
  id: Number(r.id), guildId: String(r.guild_id), number: r.number === null ? null : Number(r.number),
  kind: r.kind as EntryKind, status: r.status as EntryStatus, channelId: String(r.channel_id),
  messageId: r.message_id as string | null, threadId: r.thread_id as string | null,
  parentId: r.parent_id === null ? null : Number(r.parent_id), authorPrint: String(r.author_print), identified: r.identified === 1, locked: r.locked === 1,
});

export function createEntries(db: DatabaseSync, vault: Vault) {
  const one = (where: string, ...args: (string | number)[]) => {
    const row = db.prepare(`SELECT * FROM entries WHERE ${where}`).get(...args);
    return row ? toEntry(row) : null;
  };
  return {
    create(entry: NewEntry, status: 'pending' | 'publishing', body: EntryBody | null, now = Date.now()): number {
      return Number(db.prepare(`INSERT INTO entries (guild_id, kind, status, channel_id, parent_id, author_sealed, author_print, body_sealed, created_at, identified)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(entry.guildId, entry.kind, status, entry.channelId, entry.parentId ?? null,
        vault.seal(entry.authorId), vault.fingerprint(entry.guildId, entry.authorId), body && vault.seal(JSON.stringify(body)), now, entry.identified ? 1 : 0).lastInsertRowid);
    },
    get: (id: number) => one('id = ?', id),
    byMessage: (guildId: string, messageId: string) => one('guild_id = ? AND message_id = ?', guildId, messageId),
    byNumber: (guildId: string, number: number) => one('guild_id = ? AND number = ?', guildId, number),
    authorId: (id: number) => vault.open(String(db.prepare('SELECT author_sealed FROM entries WHERE id = ?').get(id)!.author_sealed)),
    body(id: number): EntryBody | null {
      const sealed = db.prepare('SELECT body_sealed FROM entries WHERE id = ?').get(id)?.body_sealed;
      return sealed ? (JSON.parse(vault.open(String(sealed))) as EntryBody) : null;
    },
    /** Change l'état seulement s'il vaut encore `from` : un double clic n'agit qu'une fois. */
    move: (id: number, from: EntryStatus, to: EntryStatus) => Number(db.prepare('UPDATE entries SET status = ? WHERE id = ? AND status = ?').run(to, id, from).changes) === 1,
    nextNumber: (guildId: string) => Number(db.prepare('SELECT last FROM counters WHERE guild_id = ?').get(guildId)?.last ?? 0) + 1,
    markPublished(id: number, guildId: string, number: number, messageId: string): void {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('INSERT INTO counters VALUES (?, ?) ON CONFLICT DO UPDATE SET last = excluded.last').run(guildId, number);
        db.prepare("UPDATE entries SET status = 'published', number = ?, message_id = ?, body_sealed = NULL WHERE id = ?").run(number, messageId, id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    forgetBody: (id: number) => { db.prepare('UPDATE entries SET body_sealed = NULL WHERE id = ?').run(id); },
    setThread: (id: number, threadId: string) => { db.prepare('UPDATE entries SET thread_id = ? WHERE id = ?').run(threadId, id); },
    discard: (id: number) => { db.prepare("DELETE FROM entries WHERE id = ? AND status IN ('publishing', 'pending')").run(id); },
    lastSubmissionAt(guildId: string, userId: string): number | null {
      const at = db.prepare('SELECT max(created_at) AS at FROM entries WHERE guild_id = ? AND author_print = ?').get(guildId, vault.fingerprint(guildId, userId))?.at;
      return at === null || at === undefined ? null : Number(at);
    },
    setLocked: (id: number, locked: boolean) => { db.prepare('UPDATE entries SET locked = ? WHERE id = ?').run(locked ? 1 : 0, id); },
    countSince: (guildId: string, since: number) => Number(db.prepare("SELECT count(*) AS n FROM entries WHERE guild_id = ? AND created_at > ? AND status <> 'rejected'").get(guildId, since)!.n),
    /** Les avertissements de réponse sont actifs par défaut : on ne garde que les refus. */
    wantsNotice: (authorPrint: string) => db.prepare('SELECT 1 FROM notice_off WHERE author_print = ?').get(authorPrint) === undefined,
    setNotice(authorPrint: string, on: boolean): void {
      db.prepare(on ? 'DELETE FROM notice_off WHERE author_print = ?' : 'INSERT OR IGNORE INTO notice_off VALUES (?)').run(authorPrint);
    },
    /** Dernières confessions et derniers sondages encore en ligne, du plus récent au plus ancien. */
    recent: (guildId: string, limit: number) => db.prepare("SELECT * FROM entries WHERE guild_id = ? AND status = 'published' AND kind <> 'reply' ORDER BY number DESC LIMIT ?").all(guildId, limit).map(toEntry),
    prompt: (channelId: string) => db.prepare('SELECT message_id FROM prompts WHERE channel_id = ?').get(channelId)?.message_id as string | undefined,
    setPrompt: (channelId: string, messageId: string) => { db.prepare('INSERT INTO prompts VALUES (?, ?) ON CONFLICT DO UPDATE SET message_id = excluded.message_id').run(channelId, messageId); },
  };
}
export type Entries = ReturnType<typeof createEntries>;
