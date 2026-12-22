import type { DatabaseSync } from 'node:sqlite';
import type { GuildSettings, LogEventName, LogField } from './settings.ts';

export interface Author { id: string; name: string; avatarUrl: string; createdAt: number; joinedAt: number | null; roleIds: string[] }
export interface LogEvent {
  name: LogEventName;
  number?: number;
  author?: Author;
  text?: string;
  attachments?: string[];
  channelId?: string;
  link?: string;
  moderatorId?: string;
  detail?: string;
}
export interface LogPayload { event: LogEventName; number?: number; exempt: boolean; avatarUrl?: string; detail?: string; fields: { key: LogField; value: string }[] }
export interface LogTarget { name: 'channel' | 'webhook'; send(payload: LogPayload): Promise<void> }
export interface DeliveryResult { target: LogTarget['name']; error: string | null }

export function isExempt(member: { id: string; roleIds: string[] }, settings: Pick<GuildSettings, 'exemptUsers' | 'exemptRoles'>): boolean {
  return settings.exemptUsers.includes(member.id) || member.roleIds.some((id) => settings.exemptRoles.includes(id));
}

const IDENTITY: LogField[] = ['mention', 'name', 'id', 'avatar', 'accountAge', 'joinedAt'];
const logsName = (s: GuildSettings) => s.logEvents.length > 0 && s.logFields.some((f) => IDENTITY.includes(f));

/** Vrai si le staff pourra voir l'auteur : le membre doit alors être averti avant l'envoi. */
export function willIdentify(member: { id: string; roleIds: string[] }, s: GuildSettings): boolean {
  // La liste des membres masqués ne vaut pas pour le webhook : il montre tous les auteurs.
  if (s.logWebhookSealed !== '' && logsName(s)) return true;
  if (isExempt(member, s)) return false;
  return (s.reviewChannel !== '' && !s.reviewAnonymous) || (s.logChannel !== '' && logsName(s));
}

const date = (ms: number) => `<t:${Math.floor(ms / 1000)}:R>`;

export function buildLog(event: LogEvent, settings: GuildSettings, target: LogTarget['name'] = 'channel'): LogPayload {
  const on = (field: LogField) => settings.logFields.includes(field);
  const exempt = target === 'channel' && event.author !== undefined && isExempt(event.author, settings);
  const fields: LogPayload['fields'] = [];
  const add = (key: LogField, value: string | undefined | null) => { if (on(key) && value) fields.push({ key, value }); };
  const author = exempt ? undefined : event.author;
  if (author) {
    add('mention', `<@${author.id}>`);
    add('name', author.name);
    add('id', author.id);
    add('accountAge', date(author.createdAt));
    add('joinedAt', author.joinedAt === null ? null : date(author.joinedAt));
  }
  add('channel', event.channelId && `<#${event.channelId}>`);
  add('text', event.text);
  add('attachments', event.attachments?.join('\n'));
  add('link', event.link);
  add('moderator', event.moderatorId && `<@${event.moderatorId}>`);
  return {
    event: event.name, exempt, fields,
    ...(event.number !== undefined && { number: event.number }),
    ...(event.detail && { detail: event.detail }),
    ...(author && on('avatar') && { avatarUrl: author.avatarUrl }),
  };
}

// Les erreurs réseau peuvent contenir l'URL du webhook : on ne garde que le code.
function safeError(error: unknown): string {
  const { code, status } = (error ?? {}) as { code?: unknown; status?: unknown };
  if (code === 10015 || status === 404) return 'Destination introuvable : elle a sans doute été supprimée.';
  if (code === 50013 || code === 50001 || status === 403) return 'Discord refuse l’accès à cette destination.';
  return 'Envoi impossible pour le moment.';
}

export async function deliverLog(payload: LogPayload, targets: LogTarget[]): Promise<DeliveryResult[]> {
  return Promise.all(targets.map(async (target) => {
    try {
      await target.send(payload);
      return { target: target.name, error: null };
    } catch (error) {
      return { target: target.name, error: safeError(error) };
    }
  }));
}

export function recordDeliveries(db: DatabaseSync, guildId: string, results: DeliveryResult[], now = Date.now()): void {
  const save = db.prepare('INSERT INTO deliveries VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET error = excluded.error, at = excluded.at');
  for (const r of results) save.run(guildId, r.target, r.error, now);
}
