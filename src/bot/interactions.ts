import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, PermissionFlagsBits, type ButtonInteraction, type ChatInputCommandInteraction, type Client, type GuildMember, type Interaction, type MessageContextMenuCommandInteraction, type ModalSubmitInteraction, type StringSelectMenuInteraction } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';
import { addBlock, clearBlocks, isBlocked, listBlocks, removeBlock } from '../core/blocks.ts';
import { checkSubmission } from '../core/checks.ts';
import type { Vault } from '../core/crypto.ts';
import type { Entries, Entry, EntryBody, EntryKind } from '../core/entries.ts';
import type { SendLog } from '../core/log-sender.ts';
import { isExempt, willIdentify, type Author, type LogEvent } from '../core/logs.ts';
import { parseChoices, type Polls } from '../core/polls.ts';
import { runExclusive } from '../core/queue.ts';
import { getSettings, type GuildSettings } from '../core/settings.ts';
import { EVERYWHERE, getState, setState } from '../core/state.ts';
import { t, type TextKey } from '../core/texts.ts';
import { menuAction, resolveCommand } from './commands.ts';
import { emojiOf, mark } from './emojis.ts';
import { readFormId, rejectForm, submissionForm } from './forms.ts';
import { refreshPoll, relative, textChannel } from './gateway.ts';
import { createPanel } from './panel.ts';
import type { createPublisher } from './publisher.ts';

export interface BotDeps { client: Client; db: DatabaseSync; vault: Vault; entries: Entries; polls: Polls; publisher: ReturnType<typeof createPublisher>; sendLog: SendLog; baseUrl: string; isDeveloper(userId: string): Promise<boolean> }
type Repliable = ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'> | MessageContextMenuCommandInteraction<'cached'> | ModalSubmitInteraction<'cached'> | StringSelectMenuInteraction<'cached'>;
const QUIET = { flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as const;
const STAFF = [PermissionFlagsBits.KickMembers, PermissionFlagsBits.BanMembers, PermissionFlagsBits.ManageGuild];
const roles = (m: GuildMember) => [...m.roles.cache.keys()].filter((id) => id !== m.guild.id);
const who = (m: GuildMember) => ({ id: m.id, roleIds: roles(m) });
const asAuthor = (m: GuildMember): Author => ({ ...who(m), name: m.user.tag, avatarUrl: m.displayAvatarURL(), createdAt: m.user.createdTimestamp, joinedAt: m.joinedTimestamp });
const messageUrl = (g: string, c: string, m: string) => `https://discord.com/channels/${g}/${c}/${m}`;

// Codes d'erreur de Discord.
const TOO_LATE = 10062, ALREADY_ANSWERED = 40060, UNKNOWN_CHANNEL = 10003, UNKNOWN_MESSAGE = 10008, NO_ACCESS = 50001, NO_PERMISSION = 50013;
function explain(error: unknown): TextKey {
  const { code, message } = error as { code?: unknown; message?: string };
  if (message === 'locked') return 'no.locked';
  if (message === 'parent-missing' || code === UNKNOWN_MESSAGE) return 'no.entry';
  return [UNKNOWN_CHANNEL, NO_ACCESS, NO_PERMISSION].includes(Number(code)) || message === 'channel' ? 'no.send' : 'no.error';
}

export function createHandler(deps: BotDeps) {
  const { client, db, vault, entries, polls, publisher, sendLog } = deps;
  const settingsFor = (guildId: string, channelId = '') => getSettings(db, guildId, channelId);
  const say = (i: Repliable, s: GuildSettings, key: TextKey, values: Record<string, string | number> = {}) => {
    const content = t(s.locale, key, values);
    return i.deferred ? i.editReply({ content, allowedMentions: { parse: [] } }) : i.reply({ content, ...QUIET });
  };
  const log = (guildId: string, event: LogEvent, s: GuildSettings) => void sendLog(guildId, event, s).catch(() => {});

  const panel = createPanel(deps);
  /** Équipe du serveur, ou développeur du bot. */
  const isStaff = async (m: GuildMember) => STAFF.some((p) => m.permissions.has(p)) || deps.isDeveloper(m.id);
  const refreshing = new Set<number>();
  const blockedEverywhere = (userId: string) => isBlocked(db, EVERYWHERE, vault.fingerprint(EVERYWHERE, userId));
  function find(guildId: string, raw: string): Entry | null {
    const number = /^#?(\d{1,9})$/.exec(raw.trim());
    if (number) return entries.byNumber(guildId, Number(number[1]));
    const link = /\/channels\/(\d+)\/\d+\/(\d+)\/?$/.exec(raw.trim());
    return link && link[1] === guildId ? entries.byMessage(guildId, link[2]!) : null;
  }
  function rootOf(entry: Entry): Entry {
    let e = entry;
    while (e.kind === 'reply' && e.parentId !== null) e = entries.get(e.parentId) ?? { ...e, parentId: null };
    return e;
  }
  const rootChannel = (entry: Entry) => rootOf(entry).channelId;
  const placeOf = (e: Entry) => (e.kind === 'reply' && e.parentId !== null ? entries.get(e.parentId)?.threadId : null) ?? e.channelId;

  async function openForm(i: ChatInputCommandInteraction<'cached'> | ButtonInteraction<'cached'> | MessageContextMenuCommandInteraction<'cached'>, kind: EntryKind, parent?: Entry | null) {
    const guild = settingsFor(i.guildId);
    if (getState(db).paused) return say(i, guild, 'no.paused');
    let channelId: string;
    if (kind === 'reply') {
      if (!parent || parent.status !== 'published') return say(i, guild, 'no.entry');
      if (rootOf(parent).locked) return say(i, guild, 'no.locked');
      channelId = rootChannel(parent);
    } else {
      if (!guild.channels.length) return say(i, guild, 'no.channel');
      const asked = i.isChatInputCommand() ? i.options.getChannel('channel')?.id : undefined;
      const here = i.channel?.isThread() ? (i.channel.parentId ?? i.channelId) : i.channelId;
      const pick = asked ?? (guild.channels.includes(here) ? here : guild.channels.length === 1 ? guild.channels[0] : undefined);
      if (!pick || !guild.channels.includes(pick)) return say(i, guild, 'no.pick', { list: guild.channels.map((c) => `<#${c}>`).join(' ').slice(0, 1800) });
      channelId = pick;
    }
    const s = settingsFor(i.guildId, channelId);
    if (!(kind === 'poll' ? s.polls : s.confessions)) return say(i, s, 'no.disabled');
    return i.showModal(submissionForm({ kind, target: kind === 'reply' ? String(parent!.id) : channelId, identified: willIdentify(who(i.member), s) }, s.locale, s.attachments));
  }

  async function submit(i: ModalSubmitInteraction<'cached'>, ref: NonNullable<ReturnType<typeof readFormId>>) {
    const parent = ref.kind === 'reply' ? entries.get(Number(ref.target)) : null;
    if (ref.kind === 'reply' && (!parent || parent.guildId !== i.guildId || parent.status !== 'published')) return say(i, settingsFor(i.guildId), 'no.entry');
    if (parent && rootOf(parent).locked) return say(i, settingsFor(i.guildId), 'no.locked');
    const channelId = parent ? rootChannel(parent) : ref.target;
    const s = settingsFor(i.guildId, channelId);
    if (!s.channels.includes(channelId)) return say(i, s, 'no.channel');
    // Le membre a accepté un avertissement précis : s'il n'est plus exact, on ne publie pas.
    const identified = willIdentify(who(i.member), s);
    if (identified && !ref.identified) return say(i, s, 'no.changed');

    if (getState(db).paused) return say(i, s, 'no.paused');
    if (s.burstLimit && entries.countSince(i.guildId, Date.now() - 600_000) >= s.burstLimit) return say(i, s, 'no.burst');

    const text = i.fields.getTextInputValue('text');
    const file = ref.kind === 'poll' ? undefined : i.fields.fields.has('file') ? i.fields.getUploadedFiles('file')?.first() : undefined;
    const options = i.fields.fields.has('options') ? i.fields.getStringSelectValues('options') : [];
    const sensitive = options.includes('sensitive');
    let poll: EntryBody['poll'];
    if (ref.kind === 'poll') {
      const choices = parseChoices(i.fields.getTextInputValue('choices'));
      const hours = Number(i.fields.getTextInputValue('hours'));
      if (!choices) return say(i, s, 'no.choices');
      if (!Number.isInteger(hours) || hours < 1 || hours > 768) return say(i, s, 'no.hours');
      poll = { choices, hours, multiple: options.includes('multiple'), hidden: options.includes('hidden') };
    }
    const print = vault.fingerprint(i.guildId, i.user.id);
    const check = checkSubmission({
      kind: ref.kind, text: poll ? [text, ...poll.choices].join('\n') : text, hasAttachment: Boolean(file), roleIds: roles(i.member), accountCreatedAt: i.user.createdTimestamp,
      lastSubmissionAt: entries.lastSubmissionAt(i.guildId, i.user.id), blocked: isBlocked(db, i.guildId, print) || blockedEverywhere(i.user.id), now: Date.now(),
    }, s);
    const author = identified ? { author: asAuthor(i.member) } : {};
    const event = { ...author, text, channelId, ...(file && { attachments: [file.url] }) };
    if (!check.ok) {
      if (check.reason === 'filter') log(i.guildId, { name: 'filter', ...event }, s);
      return say(i, s, `no.${check.reason}`, { when: check.retryAt ? relative(check.retryAt) : '' });
    }
    if (check.filtered) log(i.guildId, { name: 'filter', ...event }, s);
    // Le filtre a relu question et choix ensemble : on les sépare à nouveau.
    const lines = check.text.split('\n');
    const cleanText = poll ? lines.slice(0, lines.length - poll.choices.length).join('\n') : check.text;
    if (poll) poll = { ...poll, choices: lines.slice(-poll.choices.length).map((c, n, all) => (all.indexOf(c) === n ? c : `${c.slice(0, 50)} (${n + 1})`)) };
    const body: EntryBody = { text: sensitive && cleanText ? `||${cleanText.replaceAll('||', '| |')}||` : cleanText, files: file ? [{ url: file.url, name: sensitive ? `SPOILER_${file.name}` : file.name }] : [], ...(poll && { poll }) };
    const entry = { guildId: i.guildId, channelId, kind: ref.kind, authorId: i.user.id, identified, ...(parent && { parentId: parent.id }) };

    if (check.needsReview) {
      if (!s.reviewChannel) return say(i, s, 'no.filter');
      const id = publisher.submitForReview(entry, body);
      try { await sendReview(id, body, s, channelId, identified && !s.reviewAnonymous && !isExempt(who(i.member), s) ? i.user.id : null); }
      catch (error) { entries.discard(id); throw error; }
      return say(i, s, 'sent.review');
    }
    const done = await publisher.publish(entry, body);
    const link = messageUrl(i.guildId, done.channelId, done.messageId);
    log(i.guildId, { name: ref.kind, number: done.number, ...event, text: cleanText, link }, s);
    if (parent) void tellAuthors(parent, i.user.id, link, body.text, s);
    return say(i, s, 'sent.published', { link });
  }

  const noticeButton = (s: GuildSettings, guildId: string, on: boolean) => new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`${on ? 'mute' : 'unmute'}:${guildId}`).setLabel(t(s.locale, on ? 'dm.mute' : 'dm.unmute')).setStyle(ButtonStyle.Secondary));

  /** Prévient en privé l'auteur visé et celui de la confession d'origine, sauf refus de leur part. */
  async function tellAuthors(parent: Entry, replierId: string, link: string, text: string, s: GuildSettings): Promise<void> {
    if (!s.replyNotices) return;
    const targets = new Map([parent, rootOf(parent)].map((e) => [e.authorPrint, e.id]));
    const hidden = text.startsWith('||') && text.endsWith('||');
    const extract = (hidden ? text.slice(2, -2) : text).slice(0, 300).replace(/\n+/g, ' ').trim();
    const quote = extract && `\n> ${hidden ? `||${extract}||` : extract}`;
    for (const [print, entryId] of targets) {
      const authorId = entries.authorId(entryId);
      if (authorId === replierId || !entries.wantsNotice(print)) continue;
      const content = t(s.locale, 'dm.reply', { guild: client.guilds.cache.get(parent.guildId)?.name ?? '', link }) + quote;
      // Messages privés fermés : rien à faire.
      await client.users.send(authorId, { content, components: [noticeButton(s, parent.guildId, true)], allowedMentions: { parse: [] } }).catch(() => {});
    }
  }
  /** Bouton d'un message privé : coupe ou réactive les avertissements pour ce serveur. */
  async function switchNotice(i: ButtonInteraction): Promise<void> {
    const [action, guildId = ''] = i.customId.split(':');
    const on = action === 'unmute';
    entries.setNotice(vault.fingerprint(guildId, i.user.id), on);
    await i.update({ components: [noticeButton(settingsFor(guildId), guildId, on)] });
  }

  async function report(i: Repliable, entry: Entry | null, reason: string) {
    const s = settingsFor(i.guildId);
    if (!entry || entry.status !== 'published') return say(i, s, 'no.entry');
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const place = placeOf(entry);
    const message = await (await textChannel(client, place)).messages.fetch(entry.messageId!).catch(() => null);
    const text = message?.embeds[0]?.description ?? '';
    db.prepare("INSERT INTO tickets (guild_id, kind, entry_id, author_print, body_sealed, created_at) VALUES (?, 'report', ?, ?, ?, ?)").run(i.guildId, entry.id, vault.fingerprint(i.guildId, i.user.id), vault.seal(JSON.stringify({ text, reason })), Date.now());
    log(i.guildId, { name: 'report', number: entry.number!, text, channelId: entry.channelId, link: messageUrl(i.guildId, place, entry.messageId!), ...(reason && { detail: reason }) }, s);
    return say(i, s, 'ok.reported');
  }

  async function erase(i: Repliable, entry: Entry | null, staff: boolean) {
    const s = settingsFor(i.guildId, entry?.channelId);
    if (staff && !(await isStaff(i.member))) return say(i, s, 'no.staff');
    if (!entry) return say(i, s, 'no.entry');
    if (!staff && entry.authorPrint !== vault.fingerprint(i.guildId, i.user.id)) return say(i, s, 'no.author');
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const ok = await publisher.remove(entry.id);
    if (ok) log(i.guildId, { name: 'removed', number: entry.number!, channelId: entry.channelId, ...(await authorOf(entry)), ...(staff && { moderatorId: i.user.id }) }, s);
    return say(i, s, ok ? 'ok.deleted' : 'no.entry');
  }

  async function lock(i: Repliable, entry: Entry | null) {
    const s = settingsFor(i.guildId, entry?.channelId);
    if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
    if (!entry || entry.status !== 'published') return say(i, s, 'no.entry');
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const root = rootOf(entry);
    entries.setLocked(root.id, !root.locked);
    log(i.guildId, { name: 'block', moderatorId: i.user.id, number: root.number ?? 0, channelId: root.channelId, detail: t(s.locale, root.locked ? 'log.unlocked' : 'log.locked') }, s);
    let partial = false;
    if (root.threadId) {
      const thread = await client.channels.fetch(root.threadId).catch(() => null);
      if (thread?.isThread()) await thread.setLocked(!root.locked).catch(() => { partial = !root.locked; });
    }
    return i.editReply([t(s.locale, root.locked ? 'ok.unlocked' : 'ok.locked'), partial && t(s.locale, 'lock.partial')].filter(Boolean).join(' '));
  }

  async function block(i: Repliable, entry: Entry | null) {
    const s = settingsFor(i.guildId);
    if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
    if (!entry) return say(i, s, 'no.entry');
    addBlock(db, i.guildId, { fingerprint: entry.authorPrint, entryNumber: entry.number ?? 0 });
    log(i.guildId, { name: 'block', moderatorId: i.user.id, number: entry.number ?? 0 }, s);
    return say(i, s, 'ok.blocked');
  }

  function menu(i: MessageContextMenuCommandInteraction<'cached'>) {
    const entry = entries.byMessage(i.guildId, i.targetId);
    if (!entry) return say(i, settingsFor(i.guildId), 'no.murmur');
    switch (menuAction(i.commandName)) {
      case 'reply': return openForm(i, 'reply', entry);
      case 'report': return report(i, entry, '');
      case 'remove': return erase(i, entry, true);
      case 'block': return block(i, entry);
    }
  }

  async function sendReview(id: number, body: EntryBody, s: GuildSettings, channelId: string, authorId: string | null) {
    const embed = new EmbedBuilder().setTitle(`${mark('look')} ${t(s.locale, 'review.title')}`.trim()).setColor(0x7fdcff).addFields({ name: t(s.locale, 'field.channel'), value: `<#${channelId}>` });
    if (body.text) embed.setDescription(body.text);
    if (body.poll) embed.addFields({ name: t(s.locale, 'form.options'), value: body.poll.choices.join('\n') });
    if (authorId) embed.addFields({ name: t(s.locale, 'field.mention'), value: `<@${authorId}>` });
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`accept:${id}`).setEmoji(emojiOf('yes', '✅')!).setLabel(t(s.locale, 'review.approve')).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`decline:${id}`).setEmoji(emojiOf('no', '✖️')!).setLabel(t(s.locale, 'review.reject')).setStyle(ButtonStyle.Secondary));
    await (await textChannel(client, s.reviewChannel)).send({ embeds: [embed], components: [row], files: body.files.map((f) => ({ attachment: f.url, name: f.name })), allowedMentions: { parse: [] } });
  }

  /** L'auteur n'est joint au log que s'il a été averti avant l'envoi, et s'il n'est pas exempté depuis. */
  async function authorOf(entry: Entry): Promise<{ author?: Author }> {
    if (!entry.identified) return {};
    const guild = client.guilds.cache.get(entry.guildId);
    const member = await guild?.members.fetch(entries.authorId(entry.id)).catch(() => null);
    return member ? { author: asAuthor(member) } : {};
  }

  async function accept(i: ButtonInteraction<'cached'>, id: number) {
    const entry = entries.get(id);
    const s = settingsFor(i.guildId, entry?.channelId);
    if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
    if (!entry || entry.guildId !== i.guildId) return say(i, s, 'no.entry');
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const body = entries.body(id);
    const files = [...i.message.attachments.values()].map((a) => ({ url: a.url, name: a.name }));
    const done = await publisher.approve(id, files);
    if (!done) return say(i, s, 'review.done');
    const link = messageUrl(i.guildId, done.channelId, done.messageId);
    const line = t(s.locale, 'review.approved', { who: `<@${i.user.id}>`, link });
    await i.message.edit({ content: line, components: [], allowedMentions: { parse: [] } }).catch(() => {});
    const parent = entry.parentId === null ? null : entries.get(entry.parentId);
    if (parent) void tellAuthors(parent, entries.authorId(id), link, body?.text ?? '', s);
    log(i.guildId, { name: 'approved', number: done.number, ...(await authorOf(entry)), text: body?.text ?? '', attachments: files.map((f) => f.url), channelId: entry.channelId, link, moderatorId: i.user.id }, s);
    return say(i, s, 'sent.published', { link });
  }

  async function refuse(i: ModalSubmitInteraction<'cached'>, id: number) {
    const entry = entries.get(id);
    const s = settingsFor(i.guildId, entry?.channelId);
    if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
    if (!entry || entry.guildId !== i.guildId) return say(i, s, 'no.entry');
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const reason = i.fields.getTextInputValue('reason').trim();
    const text = entries.body(id)?.text ?? '';
    if (!publisher.reject(id)) return say(i, s, 'review.done');
    const line = t(s.locale, 'review.rejected', { who: `<@${i.user.id}>` });
    await i.message?.edit({ content: line, components: [], allowedMentions: { parse: [] } }).catch(() => {});
    const dm = [t(s.locale, 'dm.rejected', { guild: i.guild.name }), reason && t(s.locale, 'dm.reason', { reason })].filter(Boolean).join('\n');
    await client.users.send(entries.authorId(id), { content: dm, allowedMentions: { parse: [] } }).catch(() => {});
    log(i.guildId, { name: 'rejected', ...(await authorOf(entry)), text, channelId: entry.channelId, moderatorId: i.user.id, ...(reason && { detail: reason }) }, s);
    return i.editReply({ content: line, allowedMentions: { parse: [] } });
  }

  async function vote(i: StringSelectMenuInteraction<'cached'>, id: number) {
    const entry = entries.get(id);
    const s = settingsFor(i.guildId, entry?.channelId);
    if (!entry || entry.guildId !== i.guildId || !polls.vote(id, vault.fingerprint(i.guildId, i.user.id), i.values.map(Number))) return say(i, s, 'no.vote');
    await say(i, s, 'poll.thanks');
    // Une seule mise à jour en attente suffit : elle lira les votes les plus récents.
    if (refreshing.has(id)) return;
    refreshing.add(id);
    await runExclusive(`poll:${id}`, async () => {
      refreshing.delete(id);
      const state = polls.state(id);
      if (state && !state.closed) await refreshPoll(i.message, state, s.locale);
    }).catch((error: { code?: unknown }) => console.error('Sondage non actualisé', { code: error.code ?? 'inconnu' }));
  }

  async function command(i: ChatInputCommandInteraction<'cached'>) {
    const s = settingsFor(i.guildId);
    const name = resolveCommand(i.commandName, s);
    const linked = () => find(i.guildId, i.options.getString('link', true));
    const print = (id: string) => vault.fingerprint(i.guildId, id);
    switch (name) {
      case 'confess': return openForm(i, 'confession');
      case 'poll': return openForm(i, 'poll');
      case 'reply': return openForm(i, 'reply', linked());
      case 'help': return say(i, s, 'help');
      case 'checklogs': {
        const spots = [s, ...s.channels.map((c) => settingsFor(i.guildId, c))];
        const seen = spots.some((x) => willIdentify(who(i.member), x));
        return say(i, s, seen ? 'logs.identified' : isExempt(who(i.member), s) ? 'logs.exempt' : 'logs.off');
      }
      case 'delete': return erase(i, linked(), false);
      case 'remove': return erase(i, linked(), true);
      case 'lock': return lock(i, linked());
      case 'report': return report(i, linked(), i.options.getString('reason') ?? '');
      case 'notify': {
        const on = i.options.getBoolean('enabled') ?? !entries.wantsNotice(print(i.user.id));
        entries.setNotice(print(i.user.id), on);
        return say(i, s, on ? 'ok.notify-on' : 'ok.notify-off');
      }
      case 'appeal': {
        // Un blocage général se conteste auprès du développeur, pas de l'équipe du serveur.
        const scope = blockedEverywhere(i.user.id) ? EVERYWHERE : i.guildId;
        const mine = vault.fingerprint(scope, i.user.id);
        if (!isBlocked(db, scope, mine)) return say(i, s, 'no.notblocked');
        db.prepare("DELETE FROM tickets WHERE guild_id = ? AND kind = 'appeal' AND author_print = ? AND status = 'open'").run(scope, mine);
        db.prepare("INSERT INTO tickets (guild_id, kind, author_print, body_sealed, created_at) VALUES (?, 'appeal', ?, ?, ?)").run(scope, mine, vault.seal(JSON.stringify({ text: i.options.getString('message', true), reason: '' })), Date.now());
        if (scope === i.guildId) log(i.guildId, { name: 'report', detail: t(s.locale, 'log.appeal'), text: i.options.getString('message', true) }, s);
        return say(i, s, 'ok.appeal');
      }
      case 'confessban': case 'confessunban': {
        if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
        const sub = i.options.getSubcommand();
        if (sub === 'list') {
          const lines = listBlocks(db, i.guildId).map((b) => `• ${b.label}${b.expiresAt ? ` · ${relative(b.expiresAt)}` : ''}${b.reason ? ` · ${b.reason}` : ''}`);
          return i.reply({ content: lines.join('\n').slice(0, 1900) || t(s.locale, 'blocks.none'), ...QUIET });
        }
        const moderator = { name: 'block', moderatorId: i.user.id } as const;
        if (sub === 'clear') {
          const n = clearBlocks(db, i.guildId);
          log(i.guildId, { ...moderator, detail: t(s.locale, 'ok.cleared', { n }) }, s);
          return say(i, s, 'ok.cleared', { n });
        }
        const user = sub === 'user' ? i.options.getUser('user', true) : null;
        const entry = user ? null : linked();
        if (!user && !entry) return say(i, s, 'no.entry');
        const fingerprint = user ? print(user.id) : entry!.authorPrint;
        const subject = user ? { detail: `<@${user.id}>` } : { number: entry!.number ?? 0 };
        if (name === 'confessunban') {
          // Même réponse dans tous les cas : dire « pas bloqué » aiderait à deviner un auteur.
          removeBlock(db, i.guildId, { fingerprint });
          log(i.guildId, { ...moderator, ...subject }, s);
          return say(i, s, 'ok.unblocked');
        }
        const days = i.options.getInteger('days');
        const reason = i.options.getString('reason');
        addBlock(db, i.guildId, { fingerprint, ...(user ? { userId: user.id } : { entryNumber: entry!.number ?? 0 }), ...(reason && { reason }), ...(days && { expiresAt: Date.now() + days * 86_400_000 }) });
        log(i.guildId, { ...moderator, ...subject }, s);
        return say(i, s, 'ok.blocked');
      }
      case 'config': return panel.command(i);
    }
  }

  async function route(i: Interaction<'cached'>): Promise<unknown> {
    if (i.isChatInputCommand()) return command(i);
    if (i.isMessageContextMenuCommand()) return menu(i);
    if ('customId' in i && i.customId.startsWith('cfg:')) return i.isModalSubmit() ? (i.isFromMessage() ? panel.submit(i) : undefined) : panel.click(i);
    if (i.isStringSelectMenu() && i.customId.startsWith('vote:')) return vote(i, Number(i.customId.slice(5)));
    if (i.isModalSubmit()) {
      const ref = readFormId(i.customId);
      if (ref) {
        // Répondre à Discord d'abord (3 secondes maximum), attendre son tour ensuite.
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        return runExclusive(`send:${i.guildId}:${i.user.id}`, () => submit(i, ref) as Promise<unknown>);
      }
      if (i.customId.startsWith('refuse:')) return refuse(i, Number(i.customId.slice(7)));
    }
    if (i.isButton()) {
      const [action, arg] = i.customId.split(':');
      if (action === 'open' && ['confess', 'poll', 'reply'].includes(arg ?? '')) return openForm(i, arg === 'poll' ? 'poll' : arg === 'reply' ? 'reply' : 'confession', arg === 'reply' ? entries.byMessage(i.guildId, i.message.id) : undefined);
      if (action === 'accept') return accept(i, Number(arg));
      if (action === 'decline') {
        const s = settingsFor(i.guildId);
        const entry = entries.get(Number(arg));
        if (!(await isStaff(i.member))) return say(i, s, 'no.staff');
        if (!entry || entry.guildId !== i.guildId) return say(i, s, 'no.entry');
        return entry.status === 'pending' ? i.showModal(rejectForm(entry.id, s.locale)) : say(i, s, 'review.done');
      }
    }
    // Rien ne correspond : sans réponse, Discord afficherait « Échec de l'interaction ».
    if (i.isRepliable()) return say(i as Repliable, settingsFor(i.guildId), 'no.expired');
  }

  return async function handle(i: Interaction): Promise<void> {
    if (i.isButton() && /^(un)?mute:\d+$/.test(i.customId)) {
      await switchNotice(i).catch((error: { code?: unknown }) => console.error('Avertissement non modifié', { code: error.code ?? 'inconnu' }));
      return;
    }
    if (!i.inCachedGuild()) {
      if (i.isRepliable()) await i.reply({ content: t(i.locale === 'fr' ? 'fr' : 'en', 'no.guild'), ...QUIET }).catch(() => {});
      return;
    }
    try { await route(i); }
    catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === ALREADY_ANSWERED) {
        setState(db, { duplicateAt: Date.now() });
        console.error('Un autre Murmure tourne avec le même token et répond à ma place. Arrête l’un des deux.');
        return;
      }
      // Jamais le message d'erreur complet : il peut contenir le texte envoyé.
      console.error('Interaction en échec', { type: i.type, code: code ?? (error as Error).name });
      if (code === TOO_LATE || !i.isRepliable()) return;
      const s = settingsFor(i.guildId);
      const content = t(s.locale, explain(error));
      await (i.deferred && !i.replied ? i.editReply({ content, allowedMentions: { parse: [] } }) : i.replied ? i.followUp({ content, ...QUIET }) : i.reply({ content, ...QUIET })).catch(() => {});
    }
  };
}
