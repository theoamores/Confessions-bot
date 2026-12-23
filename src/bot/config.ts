import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, type Attachment, type ButtonInteraction, type ChatInputCommandInteraction, type Client, type ModalSubmitInteraction, type StringSelectMenuInteraction } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';
import { addBlock, listBlocks, removeBlock } from '../core/blocks.ts';
import type { Vault } from '../core/crypto.ts';
import { applyFilter } from '../core/filter.ts';
import type { SendLog } from '../core/log-sender.ts';
import { getSettings, LOG_EVENTS, LOG_FIELDS, saveSettings, SettingsError, type GuildSettings } from '../core/settings.ts';
import { EVERYWHERE, getState, setState, type AppState } from '../core/state.ts';
import { t, type TextKey } from '../core/texts.ts';
import { openTickets, settleTicket } from '../core/tickets.ts';
import { checkPatterns, exportSettings, importSettings } from '../core/transfer.ts';
import { maskWebhook, parseWebhookUrl } from '../core/webhook.ts';
import { BUILT_IN } from './commands.ts';
import { buttonRow, relative, textChannel } from './gateway.ts';
import { channelButtons, type createPublisher } from './publisher.ts';

export interface ConfigDeps { client: Client; db: DatabaseSync; vault: Vault; sendLog: SendLog; publisher: Pick<ReturnType<typeof createPublisher>, 'restoreButtons'>; baseUrl: string; isDeveloper(userId: string): Promise<boolean> }
type Command = ChatInputCommandInteraction<'cached'>;
type Part = ButtonInteraction<'cached'> | StringSelectMenuInteraction<'cached'>;
type Patch = Partial<GuildSettings>;
const SILENT = { allowedMentions: { parse: [] as never[] } };
const IMAGE_LIMIT = 7_000_000, IMPORT_LIMIT = 200_000;

/** « 30m », « 2h », « 1j » ou « 1d » ; un nombre seul compte en minutes. Renvoie des secondes, ou null. */
export function parseDuration(raw: string): number | null {
  const m = /^(\d{1,6})\s*(s|m|min|h|j|d)?$/i.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * { s: 1, m: 60, min: 60, h: 3600, j: 86400, d: 86400 }[(m[2] ?? 'm').toLowerCase() as 's'];
}
/** « - » efface une valeur : Discord ne permet pas d'envoyer un texte vide. */
const orEmpty = (value: string) => (value.trim() === '-' ? '' : value.trim());

export function createConfig({ client, db, vault, sendLog, publisher, baseUrl, isDeveloper }: ConfigDeps) {
  const L = (guildId: string) => { const en = getSettings(db, guildId).locale === 'en'; return (fr: string, english: string) => (en ? english : fr); };
  const tell = (i: Command | Part | ModalSubmitInteraction<'cached'>, content: string, more: object = {}) => {
    const message = { content: content.slice(0, 2000), ...SILENT, ...more };
    return i.deferred ? i.editReply(message) : i.reply({ ...message, flags: MessageFlags.Ephemeral });
  };
  const wait = (i: Command | ModalSubmitInteraction<'cached'>) => i.deferReply({ flags: MessageFlags.Ephemeral });
  const note = (guildId: string, moderatorId: string, detail: string) => void sendLog(guildId, { name: 'settings', moderatorId, detail }, getSettings(db, guildId)).catch(() => {});

  /** Salon visé par « only-in », ou '' pour tout le serveur. */
  function scopeOf(i: Command): string {
    const id = i.options.getChannel('only-in')?.id;
    if (!id) return '';
    const s = getSettings(db, i.guildId), say = L(i.guildId);
    if (!s.advanced) throw new SettingsError('only-in', say('active d’abord les réglages par salon avec `/config general per-channel:True`.', 'first turn on settings per channel with `/config general per-channel:True`.'));
    if (!s.channels.includes(id)) throw new SettingsError('only-in', say('ce salon n’est pas ouvert aux murmures.', 'this channel is not open to murmurs.'));
    return id;
  }
  function save(i: Command, patch: Patch, scope = scopeOf(i)) {
    const say = L(i.guildId);
    if (!Object.keys(patch).length) return tell(i, say('Rien à changer : remplis au moins une option.', 'Nothing to change: fill in at least one option.'));
    checkPatterns(patch);
    saveSettings(db, i.guildId, patch, i.user.id, scope);
    note(i.guildId, i.user.id, `/config ${i.options.getSubcommand()}`);
    const where = scope ? say(` pour <#${scope}>`, ` for <#${scope}>`) : '';
    return tell(i, `${L(i.guildId)('Réglage enregistré', 'Setting saved')}${where}.`);
  }
  /** Ajoute ou retire des valeurs d'une liste, sans doublon. */
  function edit(list: string[], add: string | undefined, remove: string | undefined, say: ReturnType<typeof L>): string[] {
    if (remove && !list.includes(remove)) throw new SettingsError('remove', say('cette valeur n’est pas dans la liste.', 'this value is not in the list.'));
    return [...new Set([...list.filter((v) => v !== remove), ...(add ? [add] : [])])];
  }
  const defined = (patch: Record<string, unknown>) => Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null && v !== undefined)) as Patch;

  function overview(guildId: string, scope: string) {
    const s = getSettings(db, guildId, scope), say = L(guildId), none = say('aucun', 'none');
    const yes = (v: boolean) => (v ? say('oui', 'yes') : say('non', 'no'));
    const many = (ids: string[], mark: string) => ids.map((id) => `<${mark}${id}>`).join(' ') || none;
    const time = (n: number) => (!n ? none : n % 86400 === 0 ? `${n / 86400} ${say('j', 'd')}` : n % 3600 === 0 ? `${n / 3600} h` : `${Math.round(n / 60)} min`);
    const label = (prefix: 'field' | 'log', keys: readonly string[]) => keys.map((k) => t(s.locale, `${prefix}.${k}` as TextKey)).join(', ') || none;
    const ref = s.logWebhookSealed ? parseWebhookUrl(vault.open(s.logWebhookSealed)) : null;
    const field = (name: string, rows: [string, string | number][]) => ({ name, value: rows.map(([k, v]) => `**${k}** : ${v}`).join('\n').slice(0, 1024) });
    return new EmbedBuilder().setColor(0xffd23f).setTitle(scope ? say('Réglages du salon', 'Channel settings') : say('Réglages du serveur', 'Server settings')).setDescription(`${scope ? `<#${scope}>\n` : ''}Dashboard : ${baseUrl}/g/${guildId}`).addFields(
      field(say('Publier', 'Publish'), [[say('Salons', 'Channels'), many(s.channels.slice(0, 20), '#')], [say('Murmures', 'Murmurs'), yes(s.confessions)], [say('Sondages', 'Polls'), yes(s.polls)], [say('Fichiers', 'Files'), yes(s.attachments)], [say('Fil automatique', 'Automatic thread'), yes(s.autoThread)], [say('MP des échos', 'Echo messages'), yes(s.replyNotices)], [say('Boutons des anciens murmures', 'Buttons on older murmurs'), { all: say('tous', 'all'), reply: say('répondre', 'reply'), none: say('aucun', 'none') }[s.oldButtons]], [say('Réglages par salon', 'Settings per channel'), yes(s.advanced)], [say('Langue', 'Language'), s.locale]]),
      field(say('Protéger', 'Protect'), [[say('Relecture', 'Review'), s.reviewChannel ? `<#${s.reviewChannel}>, ${s.reviewAnonymous ? say('auteurs cachés', 'authors hidden') : say('auteurs visibles', 'authors visible')}` : none], [say('Attente', 'Cooldown'), time(s.cooldownSeconds)], [say('Âge du compte', 'Account age'), time(s.minAccountAgeSeconds)], [say('Limite par 10 min', 'Limit per 10 min'), s.burstLimit || none], [say('Rôles autorisés', 'Allowed roles'), many(s.allowedRoles.slice(0, 10), '@&')], [say('Rôles exclus', 'Excluded roles'), many(s.deniedRoles.slice(0, 10), '@&')], [say('Filtre', 'Filter'), `${s.filterWords.length + s.filterFragments.length + s.filterPatterns.length} (${{ reject: say('refuser', 'refuse'), review: say('relire', 'review'), mask: say('masquer', 'mask') }[s.filterAction]})`]]),
      field(say('Personnaliser', 'Personalise'), [[say('Titres', 'Titles'), `${s.confessionTitle.slice(0, 60)} / ${s.replyTitle.slice(0, 60)}`], [say('Pied', 'Footer'), s.footer.slice(0, 150) || none], [say('Couleur', 'Colour'), s.color || say('au hasard', 'random')], [say('Boutons', 'Buttons'), [s.confessLabel, s.pollLabel, s.replyLabel].map((x) => x.slice(0, 40) || say('caché', 'hidden')).join(' / ')], ['Alias', [...s.confessAliases, ...s.replyAliases].map((a) => `/${a}`).slice(0, 10).join(' ') || none]]),
      field('Journal', [[say('Salon', 'Channel'), s.logChannel ? `<#${s.logChannel}>` : none], ['Webhook', ref ? maskWebhook(ref) : none], [say('Informations', 'Information'), label('field', s.logFields)], [say('Événements', 'Events'), label('log', s.logEvents)], [say('Masqués dans le salon', 'Hidden in the channel'), `${s.exemptUsers.length} ${say('membres', 'members')}, ${many(s.exemptRoles.slice(0, 8), '@&')}`]]),
    );
  }
  function contentMenus(guildId: string, scope: string) {
    const s = getSettings(db, guildId, scope), say = L(guildId);
    const menu = (what: 'fields' | 'events', all: readonly string[], chosen: readonly string[], prefix: string, hint: string) => new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(`cfg:${what}:${scope || 0}`).setPlaceholder(hint).setMinValues(0).setMaxValues(all.length).addOptions(all.map((value) => ({ value, label: t(s.locale, `${prefix}.${value}` as TextKey), default: chosen.includes(value) }))));
    return {
      content: say('Choisis ce que les logs montrent. Chaque choix est enregistré aussitôt. Si l’auteur est visible, le formulaire le dit au membre.', 'Choose what logs show. Each choice is saved at once. If the author is visible, the form tells the member.'),
      components: [menu('fields', LOG_FIELDS, s.logFields, 'field', say('Informations affichées', 'Information shown')), menu('events', LOG_EVENTS, s.logEvents, 'log', say('Événements suivis', 'Events followed'))],
    };
  }
  function ticketCard(guildId: string, everywhere: boolean) {
    const say = L(guildId), all = openTickets(db, vault, everywhere ? EVERYWHERE : guildId), first = all[0];
    if (!first) return { content: say('Rien à traiter.', 'Nothing to handle.'), embeds: [], components: [] };
    const id = (action: string) => `cfg:ticket:${everywhere ? 'all' : 'here'}:${first.id}:${action}`;
    const buttons = [...(first.kind === 'appeal' ? [new ButtonBuilder().setCustomId(id('accept')).setLabel(say('Lever le blocage', 'Lift the block')).setStyle(ButtonStyle.Success)] : []), new ButtonBuilder().setCustomId(id('close')).setLabel(say('Classer', 'Close')).setStyle(ButtonStyle.Secondary)];
    const embed = new EmbedBuilder().setColor(0xffd23f).setTitle(first.kind === 'report' ? `${say('Signalement du n°', 'Report on no.')} ${first.number ?? '?'}` : say('Contestation', 'Appeal')).setDescription(first.text.slice(0, 4000) || '…');
    if (first.reason) embed.addFields({ name: say('Motif', 'Reason'), value: first.reason.slice(0, 1024) });
    return { content: `${say('À traiter', 'To handle')} : ${all.length}`, embeds: [embed], components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] };
  }
  async function image(file: Attachment | null, say: ReturnType<typeof L>): Promise<Buffer | undefined> {
    if (!file) return undefined;
    if (file.size > IMAGE_LIMIT || !/^image\/(png|jpeg|gif|webp)/.test(file.contentType ?? '')) throw new SettingsError(file.name, say('choisis une image PNG, JPEG, GIF ou WebP de moins de 7 Mo.', 'choose a PNG, JPEG, GIF or WebP image under 7 MB.'));
    return download(file);
  }
  async function download(file: Attachment): Promise<Buffer> {
    const res = await fetch(file.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error('download');
    return Buffer.from(await res.arrayBuffer());
  }

  async function server(i: Command): Promise<unknown> {
    const say = L(i.guildId), get = i.options, g = i.guildId;
    if (!i.member.permissions.has(PermissionFlagsBits.ManageGuild) && !(await isDeveloper(i.user.id))) return tell(i, t(getSettings(db, g).locale, 'no.staff'));
    const sub = get.getSubcommand();
    switch (sub) {
      case 'show': return tell(i, '', { embeds: [overview(g, scopeOf(i))] });
      case 'channel-add': return save(i, { channels: edit(getSettings(db, g).channels, get.getChannel('channel', true).id, undefined, say) }, '');
      case 'channel-remove': return save(i, { channels: edit(getSettings(db, g).channels, undefined, get.getChannel('channel', true).id, say) }, '');
      case 'channel-reset':
        db.prepare("DELETE FROM settings WHERE guild_id = ? AND channel_id = ? AND channel_id <> ''").run(g, get.getChannel('channel', true).id);
        note(g, i.user.id, '/config channel-reset');
        return tell(i, say('Ce salon suit à nouveau les réglages du serveur.', 'This channel follows the server settings again.'));
      case 'panel': {
        const s = getSettings(db, g), buttons = channelButtons(s).filter((b) => b.action !== 'reply');
        if (!s.channels.length || !buttons.length) return tell(i, t(s.locale, buttons.length ? 'no.channel' : 'no.disabled'));
        await wait(i);
        const target = await textChannel(client, get.getChannel('channel')?.id ?? i.channelId);
        await target.send({ embeds: [new EmbedBuilder().setTitle(t(s.locale, 'panel.title')).setDescription(t(s.locale, 'panel.text')).setColor(0xffd23f)], components: [buttonRow(buttons)] });
        return tell(i, t(s.locale, 'ok.panel', { channel: `<#${target.id}>` }));
      }
      case 'restore-buttons': {
        await wait(i);
        const done = await publisher.restoreButtons(g, get.getInteger('count') ?? 20);
        return tell(i, say(`Boutons mis à jour sous ${done} message(s).`, `Buttons updated under ${done} message(s).`));
      }
      case 'general': return save(i, defined({ confessions: get.getBoolean('confessions'), polls: get.getBoolean('polls'), attachments: get.getBoolean('files'), autoThread: get.getBoolean('auto-thread'), replyNotices: get.getBoolean('reply-notices'), oldButtons: get.getString('old-buttons'), advanced: get.getBoolean('per-channel'), locale: get.getString('language') }));
      case 'limits': {
        const seconds = (name: string) => {
          const raw = get.getString(name);
          const value = raw === null ? undefined : parseDuration(raw);
          if (value === null) throw new SettingsError(name, say('écris par exemple 30m, 2h, 1j ou 0.', 'write for example 30m, 2h, 1d or 0.'));
          return value;
        };
        return save(i, defined({ cooldownSeconds: seconds('cooldown'), minAccountAgeSeconds: seconds('account-age'), burstLimit: get.getInteger('per-10-minutes') }));
      }
      case 'roles': {
        const list = get.getString('list', true) as 'allowedRoles' | 'deniedRoles' | 'exemptRoles', scope = scopeOf(i);
        const add = get.getRole('add')?.id, remove = get.getRole('remove')?.id;
        return save(i, add || remove ? { [list]: edit(getSettings(db, g, scope)[list], add, remove, say) } : {}, scope);
      }
      case 'hide-member': {
        const id = get.getUser('user', true).id, list = getSettings(db, g).exemptUsers.filter((x) => x !== id);
        return save(i, { exemptUsers: get.getBoolean('hidden', true) ? [...list, id] : list }, '');
      }
      case 'filter': {
        const scope = scopeOf(i), list = get.getString('list') as 'filterWords' | 'filterFragments' | 'filterPatterns' | null, add = get.getString('add')?.trim(), remove = get.getString('remove')?.trim();
        if ((add || remove) && !list) throw new SettingsError('list', say('choisis la liste à modifier.', 'choose the list to edit.'));
        const current = getSettings(db, g, scope);
        if (list && !add && !remove && !get.getString('action')) return tell(i, current[list].map((x) => `• ${x}`).join('\n') || say('Cette liste est vide.', 'This list is empty.'));
        return save(i, defined({ filterAction: get.getString('action'), ...(list && (add || remove) && { [list]: edit(current[list], add, remove, say) }) }), scope);
      }
      case 'filter-test': {
        const r = applyFilter(get.getString('text', true), getSettings(db, g, scopeOf(i)));
        return tell(i, { pass: say('Ce texte serait publié.', 'This text would be published.'), reject: say('Ce texte serait refusé.', 'This text would be refused.'), review: say('Ce texte irait en relecture.', 'This text would go to review.'), mask: `${say('Ce texte deviendrait', 'This text would become')} : ${r.text}` }[r.action]);
      }
      case 'review': case 'logs': {
        const key = sub === 'review' ? 'reviewChannel' : 'logChannel', scope = scopeOf(i), enabled = get.getBoolean('enabled'), channel = get.getChannel('channel')?.id;
        if (enabled && !channel && !getSettings(db, g, scope)[key]) throw new SettingsError('channel', say('choisis aussi le salon.', 'choose the channel too.'));
        return save(i, defined({ [key]: enabled === false ? '' : channel, ...(sub === 'review' && { reviewAnonymous: get.getBoolean('anonymous') }) }), scope);
      }
      case 'log-content': { const { content, components } = contentMenus(g, scopeOf(i)); return tell(i, content, { components }); }
      case 'webhook': {
        const action = get.getString('action', true);
        if (action === 'set') return i.showModal(new ModalBuilder().setCustomId('cfg:webhook').setTitle(say('Webhook de logs', 'Log webhook')).addLabelComponents(new LabelBuilder().setLabel(say('Adresse du webhook', 'Webhook address')).setTextInputComponent(new TextInputBuilder().setCustomId('url').setStyle(TextInputStyle.Short).setPlaceholder('https://discord.com/api/webhooks/').setMaxLength(300))));
        if (action === 'remove') {
          db.prepare("DELETE FROM deliveries WHERE guild_id = ? AND target = 'webhook'").run(g);
          return save(i, { logWebhookSealed: '' }, '');
        }
        await wait(i);
        const results = await sendLog(g, { name: 'settings', moderatorId: i.user.id, detail: 'Test' }, getSettings(db, g), true);
        return tell(i, results.map((r) => `${r.target === 'webhook' ? 'Webhook' : say('Salon', 'Channel')} : ${r.error ?? say('reçu', 'received')}`).join('\n') || say('Choisis d’abord un salon ou un webhook.', 'Choose a channel or a webhook first.'));
      }
      case 'messages': {
        const text = (name: string) => { const v = get.getString(name); return v === null ? undefined : orEmpty(v); };
        const title = text('title'), replyTitle = text('reply-title');
        if (title === '' || replyTitle === '') throw new SettingsError('title', say('un titre ne peut pas être vide.', 'a title cannot be empty.'));
        return save(i, defined({ confessionTitle: title, replyTitle, footer: text('footer'), color: text('color') }));
      }
      case 'button': {
        const which = get.getString('button', true), text = get.getString('text');
        return save(i, defined({ [`${which}Label`]: text === null ? undefined : orEmpty(text), [`${which}Style`]: get.getString('color'), replyOnReplies: get.getBoolean('under-replies') }));
      }
      case 'alias': {
        const list = get.getString('command', true) as 'confessAliases' | 'replyAliases', s = getSettings(db, g);
        const clean = (v: string | null) => v?.trim().replace(/^\//, '').toLowerCase();
        const add = clean(get.getString('add')), remove = clean(get.getString('remove'));
        if (!add && !remove) return save(i, {}, '');
        if (add && (BUILT_IN.has(add) || s.confessAliases.includes(add) || s.replyAliases.includes(add))) throw new SettingsError(`/${add}`, say('ce nom est déjà pris.', 'this name is already taken.'));
        return save(i, { [list]: edit(s[list], add, remove, say) }, '');
      }
      case 'profile': {
        await wait(i);
        const text = (name: string) => { const v = get.getString(name); return v === null ? undefined : orEmpty(v) || null; };
        const drop = get.getBoolean('reset-images') ? null : undefined;
        const patch = { nick: text('nickname'), bio: text('bio'), avatar: (await image(get.getAttachment('avatar'), say)) ?? drop, banner: (await image(get.getAttachment('banner'), say)) ?? drop };
        const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
        if (!Object.keys(given).length) return save(i, {}, '');
        try { await i.guild.members.editMe(given); } catch { return tell(i, say('Discord a refusé ce profil. Vérifie les images et la permission de changer de pseudo.', 'Discord refused this profile. Check the images and the nickname permission.')); }
        return tell(i, say('Profil appliqué sur ce serveur.', 'Profile applied on this server.'));
      }
      case 'tickets': { const { content, ...rest } = ticketCard(g, false); return tell(i, content, rest); }
      case 'stats': {
        const rows = db.prepare("SELECT kind, count(*) AS total, sum(created_at > ?) AS week FROM entries WHERE guild_id = ? AND status = 'published' GROUP BY kind").all(Date.now() - 604_800_000, g);
        const name: Record<string, string> = { confession: say('Murmures', 'Murmurs'), reply: say('Échos', 'Echoes'), poll: say('Sondages', 'Polls') };
        return tell(i, rows.map((r) => `**${name[String(r.kind)]}** : ${r.total} (${r.week} ${say('en 7 jours', 'in 7 days')})`).join('\n') || say('Rien n’a encore été publié.', 'Nothing published yet.'));
      }
      case 'history': {
        const rows = db.prepare('SELECT actor_id, fields, at FROM settings_history WHERE guild_id = ? ORDER BY id DESC LIMIT 15').all(g);
        return tell(i, rows.map((r) => `${relative(Number(r.at))} <@${r.actor_id}> : ${String(r.fields).replaceAll(',', ', ').slice(0, 90)}`).join('\n') || say('Aucune modification.', 'No changes.'));
      }
      case 'export': return tell(i, say('Sans le webhook ni les membres masqués.', 'Without the webhook or hidden members.'), { files: [new AttachmentBuilder(Buffer.from(JSON.stringify(exportSettings(db, g), null, 2)), { name: 'murmure.json' })] });
      case 'import': {
        const file = get.getAttachment('file', true);
        if (file.size > IMPORT_LIMIT) throw new SettingsError(file.name, say('fichier trop lourd.', 'file too large.'));
        await wait(i);
        try { importSettings(db, g, (await download(file)).toString('utf8'), i.user.id); }
        catch (error) { if (error instanceof SyntaxError) return tell(i, say('Ce fichier n’est pas un export Murmure.', 'This file is not a Murmure export.')); throw error; }
        note(g, i.user.id, '/config import');
        return tell(i, say('Réglages importés.', 'Settings imported.'));
      }
    }
  }

  async function whole(i: Command): Promise<unknown> {
    const say = L(i.guildId), get = i.options;
    await wait(i);
    if (!(await isDeveloper(i.user.id))) return tell(i, say('Cette commande est réservée au développeur du bot.', 'This command is for the bot’s developer only.'));
    switch (get.getSubcommand()) {
      case 'status': {
        const text = get.getString('text');
        const patch = defined({ paused: get.getBoolean('paused'), presence: get.getString('presence'), activity: text === null ? undefined : orEmpty(text) }) as Partial<AppState>;
        if (Object.keys(patch).length) setState(db, patch);
        const s = getState(db);
        return tell(i, `**${say('Envois', 'New messages')}** : ${s.paused ? say('en pause', 'paused') : say('actifs', 'active')}\n**${say('Statut', 'Status')}** : ${s.activity || say('aucun', 'none')} (${s.presence})\n${say('Appliqué dans les 15 secondes.', 'Applied within 15 seconds.')}`);
      }
      case 'servers': {
        const count = new Map(db.prepare("SELECT guild_id, count(*) AS n FROM entries WHERE status = 'published' GROUP BY guild_id").all().map((r) => [String(r.guild_id), Number(r.n)]));
        return tell(i, [...client.guilds.cache.values()].map((x) => `**${x.name}** (${x.id}) : ${x.memberCount} ${say('membres', 'members')}, ${count.get(x.id) ?? 0} ${say('publiés', 'published')}`).join('\n'));
      }
      case 'block': {
        const id = get.getUser('user', true).id, reason = get.getString('reason');
        addBlock(db, EVERYWHERE, { fingerprint: vault.fingerprint(EVERYWHERE, id), userId: id, ...(reason && { reason }) });
        return tell(i, say('Membre bloqué sur tous les serveurs.', 'Member blocked on every server.'));
      }
      case 'unblock': return tell(i, removeBlock(db, EVERYWHERE, { fingerprint: vault.fingerprint(EVERYWHERE, get.getUser('user', true).id) }) ? say('Blocage général levé.', 'Global block lifted.') : say('Ce membre n’est pas bloqué partout.', 'This member is not blocked everywhere.'));
      case 'blocks': return tell(i, listBlocks(db, EVERYWHERE).map((b) => `• ${b.label}${b.reason ? ` : ${b.reason}` : ''}`).join('\n') || say('Personne n’est bloqué.', 'Nobody is blocked.'));
      case 'appeals': { const { content, ...rest } = ticketCard(i.guildId, true); return tell(i, content, rest); }
      case 'sync': setState(db, { resync: Date.now() }); return tell(i, say('Commandes renvoyées dans les 15 secondes. Recharge ensuite Discord avec Ctrl+R.', 'Commands sent within 15 seconds. Then reload Discord with Ctrl+R.'));
      case 'leave': {
        const target = client.guilds.cache.get(get.getString('server-id', true).trim());
        if (!target || target.name.trim() !== get.getString('confirm-name', true).trim()) return tell(i, say('Le nom ne correspond pas : Murmure reste sur ce serveur.', 'The name does not match: Murmure stays on that server.'));
        // Répondre avant de partir : ensuite, Discord refuserait la réponse si c'est le serveur actuel.
        await tell(i, say(`Murmure quitte ${target.name}. Ses réglages sont conservés.`, `Murmure is leaving ${target.name}. Its settings are kept.`));
        return target.leave();
      }
    }
  }

  /** Une valeur refusée devient un message clair au lieu d'une erreur. */
  async function guard(i: Command | Part | ModalSubmitInteraction<'cached'>, job: () => Promise<unknown>): Promise<unknown> {
    try { return await job(); }
    catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      return tell(i, `**${error.field}** : ${error.message}`);
    }
  }
  const allowed = async (i: Part | ModalSubmitInteraction<'cached'>) => i.member.permissions.has(PermissionFlagsBits.ManageGuild) || isDeveloper(i.user.id);

  return {
    command: (i: Command) => guard(i, () => (i.commandName === 'developer' ? whole(i) : server(i))),
    component: (i: Part) => guard(i, async () => {
      const [, what, a, id, action] = i.customId.split(':');
      const everywhere = what === 'ticket' && a === 'all';
      if (!(everywhere ? await isDeveloper(i.user.id) : await allowed(i))) return tell(i, t(getSettings(db, i.guildId).locale, 'no.staff'));
      if (what === 'ticket') {
        settleTicket(db, everywhere ? EVERYWHERE : i.guildId, id, action);
        return i.update(ticketCard(i.guildId, everywhere));
      }
      if (!i.isStringSelectMenu() || (what !== 'fields' && what !== 'events')) return tell(i, t(getSettings(db, i.guildId).locale, 'no.expired'));
      const scope = a === '0' ? '' : a!;
      saveSettings(db, i.guildId, (what === 'fields' ? { logFields: i.values } : { logEvents: i.values }) as Patch, i.user.id, scope);
      note(i.guildId, i.user.id, '/config log-content');
      return i.update(contentMenus(i.guildId, scope));
    }),
    modal: (i: ModalSubmitInteraction<'cached'>) => guard(i, async () => {
      const say = L(i.guildId);
      if (!(await allowed(i))) return tell(i, t(getSettings(db, i.guildId).locale, 'no.staff'));
      const ref = parseWebhookUrl(i.fields.getTextInputValue('url'));
      if (!ref) return tell(i, say('Colle une adresse qui commence par https://discord.com/api/webhooks/.', 'Paste an address starting with https://discord.com/api/webhooks/.'));
      saveSettings(db, i.guildId, { logWebhookSealed: vault.seal(`https://discord.com/api/webhooks/${ref.id}/${ref.token}`) }, i.user.id);
      note(i.guildId, i.user.id, '/config webhook');
      return tell(i, say('Webhook enregistré. Il montre tous les auteurs, et le formulaire le dit aux membres. Vérifie-le avec `/config webhook action:Tester`.', 'Webhook saved. It shows every author, and the form tells members so. Check it with `/config webhook action:Test`.'));
    }),
  };
}
