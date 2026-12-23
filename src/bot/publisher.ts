import { randomInt } from 'node:crypto';
import type { Attachment, Entries, Entry, EntryBody, NewEntry, PollBody } from '../core/entries.ts';
import { runExclusive } from '../core/queue.ts';
import type { ButtonStyle, GuildSettings } from '../core/settings.ts';

export interface OutButton { action: 'confess' | 'poll' | 'reply'; label: string; style: ButtonStyle; icon: boolean }
export interface OutMessage { entryId: number; title: string; text: string; footer: string; color: number; files: Attachment[]; poll?: EntryBody['poll']; buttons: OutButton[]; icon?: 'confess' | 'reply' | 'poll'; dated: boolean; image: string }
export interface Gateway {
  send(channelId: string, message: OutMessage): Promise<string>;
  setButtons(channelId: string, messageId: string, buttons: OutButton[]): Promise<void>;
  openThread(channelId: string, messageId: string, name: string): Promise<string>;
  remove(channelId: string, messageId: string): Promise<void>;
}
export interface Published { id: number; number: number; channelId: string; messageId: string }
export interface PublisherDeps { entries: Entries; gateway: Gateway; settings(guildId: string, channelId: string): GuildSettings; openPoll?(entryId: number, poll: PollBody): void }

/** Couleurs de Murmure, tirées au hasard quand le serveur n'a rien choisi. */
export const PALETTE = ['#2ba8ff', '#1a7dff', '#7fdcff', '#0f5fd6', '#4f8dff', '#b8ecff'];
function paint(s: GuildSettings, isReply: boolean): number {
  const colors = s.palette.length ? s.palette : PALETTE;
  return Number.parseInt(((isReply && s.replyColor) || s.color || colors[randomInt(colors.length)]!).slice(1), 16);
}
/** Met le texte en forme, sauf s'il est masqué ou deviendrait trop long pour Discord. */
export function dress(text: string, style: GuildSettings['textStyle']): string {
  if (!text || text.startsWith('||')) return text;
  const dressed = { plain: text, quote: text.replace(/^/gm, '> '), italic: /[*_]/.test(text) ? text : text.replace(/^(\s*)(\S.*?)(\s*)$/gm, '$1*$2*$3'), guillemets: `« ${text} »` }[style];
  return dressed.length <= 4096 ? dressed : text;
}

export function channelButtons(s: GuildSettings): OutButton[] {
  const all: OutButton[] = [
    ...(s.confessions ? [{ action: 'confess', label: s.confessLabel, style: s.confessStyle, icon: s.buttonIcons } as const] : []),
    ...(s.polls ? [{ action: 'poll', label: s.pollLabel, style: s.pollStyle, icon: s.buttonIcons } as const] : []),
    ...(s.confessions ? [{ action: 'reply', label: s.replyLabel, style: s.replyStyle, icon: s.buttonIcons } as const] : []),
  ];
  return all.filter((b) => b.label.trim());
}

/** Boutons d'une confession qui n'est plus la dernière de son salon. */
const olderButtons = (s: GuildSettings) => (s.oldButtons === 'none' ? [] : channelButtons(s).filter((b) => s.oldButtons === 'all' || b.action === 'reply'));

export function createPublisher({ entries, gateway, settings, openPoll }: PublisherDeps) {
  async function post(id: number, entry: Pick<Entry, 'guildId' | 'channelId' | 'kind' | 'parentId'>, body: EntryBody): Promise<Published> {
    const s = settings(entry.guildId, entry.channelId);
    const number = entries.nextNumber(entry.guildId);
    const isReply = entry.kind === 'reply';
    let target = entry.channelId;
    if (isReply) {
      const parent = entry.parentId === null ? null : entries.get(entry.parentId);
      if (!parent?.messageId || parent.status !== 'published') throw new Error('parent-missing');
      if (parent.locked) throw new Error('locked');
      target = parent.threadId ?? (await gateway.openThread(parent.channelId, parent.messageId, `${s.replyTitle} · n° ${parent.number}`));
      if (!parent.threadId) entries.setThread(parent.id, target);
    }
    const buttons = channelButtons(s);
    if (body.poll) openPoll?.(id, body.poll);
    const message: OutMessage = {
      entryId: id,
      title: (isReply ? s.replyTitle : s.confessionTitle) + (s.showNumber ? ` · n° ${number}` : ''),
      text: dress(body.text, s.textStyle), footer: s.footer, color: paint(s, isReply), dated: s.showDate, image: s.bannerUrl,
      ...(s.titleIcon && { icon: isReply ? 'reply' : body.poll ? 'poll' : 'confess' } as const), files: body.files, ...(body.poll && { poll: body.poll }),
      buttons: isReply ? (s.replyOnReplies ? buttons.filter((b) => b.action === 'reply') : []) : buttons,
    };
    const messageId = await gateway.send(target, message).catch(async (error: { code?: unknown }) => {
      // Fil supprimé à la main dans Discord : on en rouvre un sous la confession.
      const parent = isReply && error.code === 10003 && entry.parentId !== null ? entries.get(entry.parentId) : null;
      if (!parent?.messageId) throw error;
      target = await gateway.openThread(parent.channelId, parent.messageId, `${s.replyTitle} · n° ${parent.number}`);
      entries.setThread(parent.id, target);
      return gateway.send(target, message);
    });
    entries.markPublished(id, entry.guildId, number, messageId);
    if (!isReply) {
      const previous = entries.prompt(entry.channelId);
      entries.setPrompt(entry.channelId, messageId);
      // L'ancien message a pu être supprimé : la publication reste valable.
      if (previous && s.oldButtons !== 'all') await gateway.setButtons(entry.channelId, previous, olderButtons(s)).catch(() => {});
      // Sans la permission de créer un fil, le murmure reste publié.
      if (s.autoThread) await gateway.openThread(entry.channelId, messageId, `${s.replyTitle} · n° ${number}`).then((thread) => entries.setThread(id, thread), () => {});
    }
    return { id, number, channelId: target, messageId };
  }

  /** Une réponse à une réponse rejoint le fil de la confession d'origine. */
  function rootOf(parentId: number): number {
    let entry = entries.get(parentId);
    while (entry?.kind === 'reply' && entry.parentId !== null) entry = entries.get(entry.parentId);
    if (!entry) throw new Error('parent-missing');
    return entry.id;
  }
  const normalize = (entry: NewEntry): NewEntry => (entry.parentId === undefined ? entry : { ...entry, parentId: rootOf(entry.parentId) });

  return {
    publish(entry: NewEntry, body: EntryBody): Promise<Published> {
      return runExclusive(entry.guildId, async () => {
        const clean = normalize(entry);
        const id = entries.create(clean, 'publishing', null);
        try { return await post(id, { ...clean, parentId: clean.parentId ?? null }, body); }
        catch (error) { entries.discard(id); throw error; }
      });
    },
    submitForReview: (entry: NewEntry, body: EntryBody): number => entries.create(normalize(entry), 'pending', body),
    /** `files` : pièces jointes relues sur le message de validation, car les liens Discord expirent. */
    async approve(id: number, files?: Attachment[]): Promise<Published | null> {
      const entry = entries.get(id);
      if (!entry) return null;
      return runExclusive(entry.guildId, async () => {
        const body = entries.body(id);
        if (!body || !entries.move(id, 'pending', 'publishing')) return null;
        try { return await post(id, entry, files ? { ...body, files } : body); }
        catch (error) { entries.move(id, 'publishing', 'pending'); throw error; }
      });
    },
    reject(id: number): boolean {
      const done = entries.move(id, 'pending', 'rejected');
      if (done) entries.forgetBody(id);
      return done;
    },
    /** Remet les boutons des dernières confessions selon les réglages actuels. Renvoie le nombre de messages mis à jour. */
    async restoreButtons(guildId: string, limit: number): Promise<number> {
      let done = 0;
      for (const entry of entries.recent(guildId, limit)) {
        const s = settings(guildId, entry.channelId);
        const latest = entries.prompt(entry.channelId) === entry.messageId;
        // Un message supprimé ou inaccessible ne doit pas arrêter les autres.
        await gateway.setButtons(entry.channelId, entry.messageId!, latest ? channelButtons(s) : olderButtons(s)).then(() => { done++; }, () => {});
      }
      return done;
    },
    async remove(id: number): Promise<boolean> {
      const entry = entries.get(id);
      if (!entry?.messageId || entry.status !== 'published') return false;
      const parent = entry.kind === 'reply' && entry.parentId !== null ? entries.get(entry.parentId) : null;
      await gateway.remove(parent?.threadId ?? entry.channelId, entry.messageId).catch((error: { code?: unknown }) => {
        // Message ou salon déjà supprimé à la main : il ne reste qu'à le noter.
        if (error.code !== 10008 && error.code !== 10003) throw error;
      });
      return entries.move(id, 'published', 'removed');
    },
  };
}
