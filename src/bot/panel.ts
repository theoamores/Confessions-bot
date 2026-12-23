import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType, EmbedBuilder, FileUploadBuilder, LabelBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits, RoleSelectMenuBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, type AnySelectMenuInteraction, type Attachment, type ButtonInteraction, type ChatInputCommandInteraction, type Client, type Guild, type MessageActionRowComponentBuilder, type ModalMessageModalSubmitInteraction } from 'discord.js';
import type { DatabaseSync } from 'node:sqlite';
import { addBlock, clearBlocks, listBlocks, removeBlock } from '../core/blocks.ts';
import type { Vault } from '../core/crypto.ts';
import { applyFilter } from '../core/filter.ts';
import type { SendLog } from '../core/log-sender.ts';
import { BUTTON_STYLES, getSettings, LOG_EVENTS, LOG_FIELDS, saveSettings, SettingsError, TEXT_STYLES, type GuildSettings } from '../core/settings.ts';
import { EVERYWHERE, getState, PRESENCES, setState, type AppState } from '../core/state.ts';
import { t, type TextKey } from '../core/texts.ts';
import { openTickets, settleTicket } from '../core/tickets.ts';
import { checkPatterns, exportSettings, importSettings } from '../core/transfer.ts';
import { maskWebhook, parseWebhookUrl } from '../core/webhook.ts';
import { BUILT_IN } from './commands.ts';
import { emojiOf, mark } from './emojis.ts';
import { buttonRow, relative, textChannel } from './gateway.ts';
import { channelButtons, type createPublisher } from './publisher.ts';

export interface PanelDeps { client: Client; db: DatabaseSync; vault: Vault; sendLog: SendLog; publisher: Pick<ReturnType<typeof createPublisher>, 'restoreButtons'>; baseUrl: string; isDeveloper(userId: string): Promise<boolean> }
type Command = ChatInputCommandInteraction<'cached'>;
type Click = ButtonInteraction<'cached'> | AnySelectMenuInteraction<'cached'>;
type Form = ModalMessageModalSubmitInteraction<'cached'>;
type Patch = Partial<GuildSettings>;
type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;
type Say = (fr: string, en: string) => string;
interface Context { guild: Guild; page: Page; scope: string; developer: boolean; notice?: string }

export const PAGES = ['home', 'publish', 'protect', 'roles', 'logs', 'privacy', 'style', 'look', 'blocks', 'tickets', 'data', 'developer', 'appeals'] as const;
export type Page = (typeof PAGES)[number];
const DEVELOPER_ONLY: Page[] = ['developer', 'appeals'];
const TITLES: Record<Page, [emoji: string, fr: string, en: string, hintFr: string, hintEn: string]> = {
  home: ['🏠', 'Vue d’ensemble', 'Overview', 'Tous les réglages en un coup d’œil', 'Every setting at a glance'],
  publish: ['✍️', 'Publier', 'Publish', 'Salons, sondages, fils, langue', 'Channels, polls, threads, language'],
  protect: ['🛡️', 'Protéger', 'Protect', 'Relecture, filtre, rythme, anti-raid', 'Review, filter, pace, raid limit'],
  roles: ['🎭', 'Rôles', 'Roles', 'Qui peut écrire', 'Who can write'],
  logs: ['📋', 'Logs', 'Logs', 'Salon, informations et événements', 'Channel, information and events'],
  privacy: ['🔗', 'Webhook et membres masqués', 'Webhook and hidden members', 'Seconde destination et exceptions', 'Second destination and exceptions'],
  style: ['🎨', 'Personnaliser', 'Personalise', 'Textes, boutons, alias, profil', 'Wording, buttons, aliases, profile'],
  look: ['✨', 'Apparence', 'Appearance', 'Style, couleurs, image, icônes', 'Style, colours, image, icons'],
  blocks: ['⛔', 'Blocages', 'Blocks', 'Bloquer ou débloquer', 'Block or unblock'],
  tickets: ['📨', 'Demandes', 'Requests', 'Signalements et contestations', 'Reports and appeals'],
  data: ['🗂️', 'Données', 'Data', 'Statistiques, historique, sauvegarde', 'Statistics, history, backup'],
  developer: ['🔧', 'Développeur', 'Developer', 'Le bot sur tous les serveurs', 'The bot on every server'],
  appeals: ['🌍', 'Contestations générales', 'Global appeals', 'Blocages valables partout', 'Blocks that apply everywhere'],
};
/** Pages dont les réglages peuvent différer d'un salon à l'autre. */
const PER_CHANNEL: Page[] = ['publish', 'protect', 'roles', 'logs', 'style', 'look'];
const ICON: Record<Page, string> = { home: 'home', publish: 'publish', protect: 'protect', roles: 'roles', logs: 'logs', privacy: 'webhook', style: 'style', look: 'look', blocks: 'blocks', tickets: 'tickets', data: 'data', developer: 'developer', appeals: 'world' };
const TOGGLES = ['confessions', 'polls', 'attachments', 'autoThread', 'replyNotices', 'advanced', 'reviewAnonymous', 'replyOnReplies', 'showNumber', 'showDate', 'titleIcon', 'buttonIcons'] as const;
const GUILD_WIDE = ['channels', 'advanced', 'locale'];
const IMAGE_LIMIT = 7_000_000, IMPORT_LIMIT = 200_000, MAX_PICKS = 25;

/** « 30m », « 2h », « 1j » ou « 1d » ; un nombre seul compte en minutes. Renvoie des secondes, ou null. */
export function parseDuration(raw: string): number | null {
  const m = /^(\d{1,6})\s*(s|m|min|h|j|d)?$/i.exec(raw.trim() || '0');
  return m && Number(m[1]) * { s: 1, m: 60, min: 60, h: 3600, j: 86400, d: 86400 }[(m[2] ?? 'm').toLowerCase() as 's'];
}
const duration = (n: number) => (!n ? '0' : n % 86400 === 0 ? `${n / 86400}j` : n % 3600 === 0 ? `${n / 3600}h` : n % 60 === 0 ? `${n / 60}m` : `${n}s`);
const lines = (raw: string) => [...new Set(raw.split('\n').map((x) => x.trim()).filter(Boolean))];
const row = (...parts: MessageActionRowComponentBuilder[]): Row => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(parts);
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const styleName = (style: GuildSettings['textStyle'], say: Say) => ({ plain: say('normal', 'plain'), quote: say('citation', 'quote'), italic: say('italique', 'italic'), guillemets: say('guillemets', 'quotation marks') })[style];

export function createPanel({ client, db, vault, sendLog, publisher, baseUrl, isDeveloper }: PanelDeps) {
  const sayFor = (guildId: string): Say => { const en = getSettings(db, guildId).locale === 'en'; return (fr, english) => (en ? english : fr); };
  const note = (guildId: string, moderatorId: string, detail: string) => void sendLog(guildId, { name: 'settings', moderatorId, detail }, getSettings(db, guildId)).catch(() => {});

  // ---- Affichage ----
  function overview(guildId: string, scope: string, say: Say): { name: string; value: string }[] {
    const s = getSettings(db, guildId, scope), none = say('aucun', 'none');
    const yes = (v: boolean) => (v ? say('oui', 'yes') : say('non', 'no'));
    const many = (ids: string[], mark: string) => (ids.slice(0, 12).map((id) => `<${mark}${id}>`).join(' ') || none) + (ids.length > 12 ? ` +${ids.length - 12}` : '');
    const ref = s.logWebhookSealed ? parseWebhookUrl(vault.open(s.logWebhookSealed)) : null;
    const field = (page: Page, rows: [string, string | number][]) => ({ name: `${mark(ICON[page], TITLES[page][0])} ${say(TITLES[page][1], TITLES[page][2])}`, value: cut(rows.map(([k, v]) => `**${k}** : ${v}`).join('\n'), 1024) });
    return [
      field('publish', [[say('Salons', 'Channels'), many(s.channels, '#')], [say('Murmures', 'Murmurs'), yes(s.confessions)], [say('Sondages', 'Polls'), yes(s.polls)], [say('Fichiers', 'Files'), yes(s.attachments)], [say('MP des échos', 'Echo messages'), yes(s.replyNotices)]]),
      field('protect', [[say('Relecture', 'Review'), s.reviewChannel ? `<#${s.reviewChannel}>, ${s.reviewAnonymous ? say('auteurs cachés', 'authors hidden') : say('auteurs visibles', 'authors visible')}` : none], [say('Attente', 'Wait'), duration(s.cooldownSeconds)], [say('Âge du compte', 'Account age'), duration(s.minAccountAgeSeconds)], [say('Limite par 10 min', 'Limit per 10 min'), s.burstLimit || none], [say('Termes filtrés', 'Filtered terms'), s.filterWords.length + s.filterFragments.length + s.filterPatterns.length]]),
      field('roles', [[say('Autorisés', 'Allowed'), s.allowedRoles.length ? many(s.allowedRoles, '@&') : say('tout le monde', 'everyone')], [say('Exclus', 'Excluded'), many(s.deniedRoles, '@&')]]),
      field('logs', [[say('Salon', 'Channel'), s.logChannel ? `<#${s.logChannel}>` : none], ['Webhook', ref ? maskWebhook(ref) : none], [say('Informations', 'Information'), s.logFields.map((k) => t(s.locale, `field.${k}`)).join(', ') || none], [say('Masqués dans le salon', 'Hidden in the channel'), `${s.exemptUsers.length + s.exemptRoles.length}`]]),
      field('style', [[say('Titres', 'Titles'), `${cut(s.confessionTitle, 60)} / ${cut(s.replyTitle, 60)}`], [say('Pied', 'Footer'), cut(s.footer, 150) || none], [say('Couleur', 'Colour'), s.color || say('au hasard', 'random')], [say('Boutons', 'Buttons'), [s.confessLabel, s.pollLabel, s.replyLabel].map((x) => cut(x, 40) || say('caché', 'hidden')).join(' / ')], ['Alias', [...s.confessAliases, ...s.replyAliases].map((a) => `/${a}`).slice(0, 10).join(' ') || none]]),
      field('look', [[say('Texte', 'Text'), styleName(s.textStyle, say)], [say('Couleurs au hasard', 'Random colours'), s.palette.join(' ') || say('celles de Murmure', 'Murmure’s own')], [say('Couleur des échos', 'Echo colour'), s.replyColor || say('comme les murmures', 'same as murmurs')], [say('Image', 'Image'), yes(Boolean(s.bannerUrl))]]),
    ];
  }

  function render(c: Context) {
    const { guild, developer } = c;
    const page = DEVELOPER_ONLY.includes(c.page) && !developer ? 'home' : c.page;
    const say = sayFor(guild.id), whole = getSettings(db, guild.id);
    const scoped = PER_CHANNEL.includes(page) && whole.advanced && whole.channels.length > 0;
    const scope = scoped && whole.channels.includes(c.scope) ? c.scope : '';
    const s = getSettings(db, guild.id, scope);
    const id = (action: string, ...args: string[]) => ['cfg', action, page, scope || '0', ...args].join(':');
    const [emoji, fr, en, hintFr, hintEn] = TITLES[page];
    const embed = new EmbedBuilder().setColor(0x2ba8ff).setTitle(`${mark(ICON[page], emoji)} ${say(fr, en)}`);
    const button = (action: string, label: string, style = ButtonStyle.Secondary, ...args: string[]) => new ButtonBuilder().setCustomId(id(action, ...args)).setLabel(cut(label, 80)).setStyle(style);
    const toggle = (key: (typeof TOGGLES)[number], label: string) => button('toggle', `${label} : ${s[key] ? say('oui', 'yes') : say('non', 'no')}`, s[key] ? ButtonStyle.Success : ButtonStyle.Secondary, key);
    const channelPick = (key: 'channels' | 'reviewChannel' | 'logChannel', hint: string) => {
      const current = key === 'channels' ? s.channels : s[key] ? [s[key]] : [];
      const menu = new ChannelSelectMenuBuilder().setCustomId(id('pick', key)).setPlaceholder(hint).setMinValues(0).setMaxValues(key === 'channels' ? MAX_PICKS : 1).setChannelTypes(key === 'channels' ? [ChannelType.GuildText, ChannelType.GuildAnnouncement] : [ChannelType.GuildText]);
      if (current.length > MAX_PICKS) return menu.setDisabled(true).setPlaceholder(say('Plus de 25 choix : utilise le dashboard', 'More than 25 choices: use the dashboard'));
      return menu.setDefaultChannels(current.filter((x) => guild.channels.cache.has(x)));
    };
    const rolePick = (key: 'allowedRoles' | 'deniedRoles' | 'exemptRoles', hint: string) => {
      const menu = new RoleSelectMenuBuilder().setCustomId(id('pick', key)).setPlaceholder(hint).setMinValues(0).setMaxValues(MAX_PICKS);
      if (s[key].length > MAX_PICKS) return menu.setDisabled(true).setPlaceholder(say('Plus de 25 choix : utilise le dashboard', 'More than 25 choices: use the dashboard'));
      return menu.setDefaultRoles(s[key].filter((x) => guild.roles.cache.has(x)));
    };
    const listPick = (key: 'logFields' | 'logEvents', all: readonly string[], prefix: string, hint: string) => new StringSelectMenuBuilder().setCustomId(id('pick', key)).setPlaceholder(hint).setMinValues(0).setMaxValues(all.length)
      .addOptions(all.map((value) => ({ value, label: t(s.locale, `${prefix}.${value}` as TextKey), default: (s[key] as string[]).includes(value) })));
    const rows: Row[] = [row(new StringSelectMenuBuilder().setCustomId(id('go')).setPlaceholder(say('Aller à…', 'Go to…')).addOptions(PAGES.filter((p) => developer || !DEVELOPER_ONLY.includes(p)).map((p) => ({ value: p, label: say(TITLES[p][1], TITLES[p][2]), description: say(TITLES[p][3], TITLES[p][4]), emoji: emojiOf(ICON[p], TITLES[p][0])!, default: p === page }))))];
    if (scoped) rows.push(row(new StringSelectMenuBuilder().setCustomId(id('scope')).addOptions([{ value: '0', label: say('Tout le serveur', 'The whole server'), default: !scope }, ...whole.channels.slice(0, 24).map((x) => ({ value: x, label: cut(`#${guild.channels.cache.get(x)?.name ?? x}`, 100), default: x === scope }))])));
    const ticketRows = (where: string) => {
      const all = openTickets(db, vault, where), first = all[0];
      if (!first) return void embed.setDescription(say('Rien à traiter.', 'Nothing to handle.'));
      embed.setDescription(`**${first.kind === 'report' ? `${say('Signalement du n°', 'Report on no.')} ${first.number ?? '?'}` : say('Contestation', 'Appeal')}**\n\n${cut(first.text, 3500) || '…'}`).setFooter({ text: `${all.length} ${say('à traiter', 'to handle')}` });
      if (first.reason) embed.addFields({ name: say('Motif', 'Reason'), value: cut(first.reason, 1024) });
      rows.push(row(...(first.kind === 'appeal' ? [button('ticket', say('Lever le blocage', 'Lift the block'), ButtonStyle.Success, String(first.id), 'accept')] : []), button('ticket', say('Classer', 'Close'), ButtonStyle.Secondary, String(first.id), 'close')));
    };
    const blockRows = (where: string) => {
      const all = listBlocks(db, where);
      rows.push(row(new UserSelectMenuBuilder().setCustomId(id('block')).setPlaceholder(say('Bloquer un membre…', 'Block a member…'))));
      if (all.length) rows.push(row(new StringSelectMenuBuilder().setCustomId(id('unblock')).setPlaceholder(say('Lever un blocage…', 'Lift a block…')).addOptions(all.slice(0, MAX_PICKS).map((b) => ({ value: String(b.id), label: cut(b.label.replace(/[<@>]/g, ''), 100), ...(b.reason && { description: cut(b.reason, 100) }) })))));
      return all;
    };

    switch (page) {
      case 'home':
        embed.setDescription(say('Choisis une page dans le menu. Chaque choix est enregistré aussitôt.', 'Choose a page in the menu. Each choice is saved at once.')).addFields(overview(guild.id, '', say));
        rows.push(row(button('panel', say('Poser les boutons ici', 'Post the buttons here'), ButtonStyle.Primary), button('restore', say('Remettre les boutons disparus', 'Restore missing buttons')), ...(URL.canParse(baseUrl) ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Dashboard').setURL(`${baseUrl}/g/${guild.id}`)] : [])));
        break;
      case 'publish':
        embed.setDescription(say('Choisis les salons où les murmures paraissent et ce que les membres peuvent envoyer.', 'Choose where murmurs appear and what members can send.'));
        if (!scope) rows.push(row(channelPick('channels', say('Salons ouverts aux murmures', 'Channels open to murmurs'))));
        rows.push(row(toggle('confessions', say('Murmures', 'Murmurs')), toggle('polls', say('Sondages', 'Polls')), toggle('attachments', say('Fichiers', 'Files')), toggle('autoThread', say('Fil automatique', 'Automatic thread')), toggle('replyNotices', say('MP des échos', 'Echo messages'))));
        if (!scope) rows.push(row(toggle('advanced', say('Réglages par salon', 'Settings per channel')), button('language', s.locale === 'fr' ? 'Langue : français' : 'Language: English')));
        break;
      case 'protect':
        embed.setDescription(say('La relecture envoie chaque message dans un salon où l’équipe le publie ou le refuse. Vide le menu pour la couper.', 'Review sends each message to a channel where staff publish or decline it. Clear the menu to turn it off.'))
          .addFields(overview(guild.id, scope, say)[1]!);
        rows.push(row(channelPick('reviewChannel', say('Salon de relecture', 'Review channel'))), row(toggle('reviewAnonymous', say('Auteurs cachés', 'Authors hidden')), button('form', say('Filtre', 'Filter'), ButtonStyle.Primary, 'filter'), button('form', say('Rythme et anti-raid', 'Pace and raid limit'), ButtonStyle.Primary, 'limits'), button('form', say('Essayer le filtre', 'Try the filter'), ButtonStyle.Secondary, 'try')));
        break;
      case 'roles':
        embed.setDescription(say('Sans rôle autorisé, tout le monde peut écrire. Un rôle exclu ne peut jamais écrire.', 'With no allowed role, everyone can write. An excluded role can never write.'));
        rows.push(row(rolePick('allowedRoles', say('Rôles autorisés', 'Allowed roles'))), row(rolePick('deniedRoles', say('Rôles exclus', 'Excluded roles'))));
        break;
      case 'logs':
        embed.setDescription(say('Si l’auteur est visible, le formulaire le dit au membre avant l’envoi.', 'If the author is visible, the form tells the member before sending.'));
        rows.push(row(channelPick('logChannel', say('Salon de logs', 'Log channel'))), row(listPick('logFields', LOG_FIELDS, 'field', say('Informations affichées', 'Information shown'))), row(listPick('logEvents', LOG_EVENTS, 'log', say('Événements suivis', 'Events followed'))));
        break;
      case 'privacy': {
        const ref = s.logWebhookSealed ? parseWebhookUrl(vault.open(s.logWebhookSealed)) : null;
        const sent = db.prepare('SELECT target, error, at FROM deliveries WHERE guild_id = ?').all(guild.id).map((d) => `${d.target === 'webhook' ? 'Webhook' : say('Salon', 'Channel')} : ${d.error ?? say('dernier envoi réussi', 'last delivery worked')} ${relative(Number(d.at))}`);
        embed.setDescription([say('Les membres et rôles choisis sont masqués dans le salon de logs. Le webhook montre tous les auteurs, et le formulaire le dit aux membres.', 'Chosen members and roles are hidden in the log channel. The webhook shows every author, and the form tells members so.'), `**${ref ? maskWebhook(ref) : say('Aucun webhook', 'No webhook')}**`, sent.join('\n')].filter(Boolean).join('\n\n'));
        const users = new UserSelectMenuBuilder().setCustomId(id('pick', 'exemptUsers')).setPlaceholder(say('Membres masqués', 'Hidden members')).setMinValues(0).setMaxValues(MAX_PICKS);
        if (s.exemptUsers.length > MAX_PICKS) users.setDisabled(true).setPlaceholder(say('Plus de 25 choix : utilise le dashboard', 'More than 25 choices: use the dashboard')); else users.setDefaultUsers(s.exemptUsers);
        rows.push(row(rolePick('exemptRoles', say('Rôles masqués', 'Hidden roles'))), row(users), row(button('form', ref ? say('Changer le webhook', 'Change the webhook') : say('Ajouter un webhook', 'Add a webhook'), ButtonStyle.Primary, 'webhook'), button('test', say('Envoyer un test', 'Send a test')), ...(ref ? [button('unhook', say('Retirer le webhook', 'Remove the webhook'), ButtonStyle.Danger)] : [])));
        break;
      }
      case 'style':
        embed.setDescription(say('Laisse vide le texte d’un bouton pour le cacher.', 'Leave a button’s text empty to hide it.')).addFields(overview(guild.id, scope, say)[4]!);
        rows.push(row(button('form', say('Titres et couleur', 'Titles and colour'), ButtonStyle.Primary, 'wording'), button('form', say('Bouton écrire', 'Write button'), ButtonStyle.Secondary, 'confess'), button('form', say('Bouton sondage', 'Poll button'), ButtonStyle.Secondary, 'poll'), button('form', say('Bouton répondre', 'Reply button'), ButtonStyle.Secondary, 'reply'), toggle('replyOnReplies', say('Répondre sous les échos', 'Reply under echoes'))),
          row(new StringSelectMenuBuilder().setCustomId(id('pick', 'oldButtons')).addOptions(([['all', 'Anciens murmures : tous les boutons', 'Older murmurs: every button'], ['reply', 'Anciens murmures : répondre seulement', 'Older murmurs: reply only'], ['none', 'Anciens murmures : aucun bouton', 'Older murmurs: no button']] as const).map(([value, a, b]) => ({ value, label: say(a, b), default: s.oldButtons === value })))));
        if (!scope) rows.push(row(button('form', say('Autres noms de commande', 'Other command names'), ButtonStyle.Secondary, 'aliases'), button('form', say('Profil du bot', 'Bot profile'), ButtonStyle.Secondary, 'profile'), button('images', say('Retirer avatar et bannière', 'Remove avatar and banner'), ButtonStyle.Danger)));
        break;
      case 'look':
        embed.setDescription(say('Donne ton style aux messages publiés. Les prochains murmures l’utiliseront.', 'Give published messages your style. The next murmurs will use it.')).addFields(overview(guild.id, scope, say)[5]!);
        rows.push(row(new StringSelectMenuBuilder().setCustomId(id('pick', 'textStyle')).addOptions(TEXT_STYLES.map((value) => ({ value, label: `${say('Texte', 'Text')} : ${styleName(value, say)}`, default: s.textStyle === value })))),
          row(toggle('showNumber', say('Numéro', 'Number')), toggle('showDate', say('Date', 'Date')), toggle('titleIcon', say('Icône du titre', 'Title icon')), toggle('buttonIcons', say('Icônes des boutons', 'Button icons'))),
          row(button('form', say('Couleurs et image', 'Colours and image'), ButtonStyle.Primary, 'colors'), button('form', say('Texte du panneau de boutons', 'Button panel text'), ButtonStyle.Secondary, 'panel')));
        break;
      case 'blocks': {
        const all = blockRows(guild.id);
        embed.setDescription(cut(all.map((b) => `• ${b.label}${b.expiresAt ? ` ${relative(b.expiresAt)}` : ''}${b.reason ? ` : ${b.reason}` : ''}`).join('\n') || say('Personne n’est bloqué.', 'Nobody is blocked.'), 4000));
        if (all.length) rows.push(row(button('ask', say('Lever tous les blocages', 'Lift every block'), ButtonStyle.Danger, 'clear')));
        break;
      }
      case 'tickets': ticketRows(guild.id); break;
      case 'data': {
        const stats = db.prepare("SELECT kind, count(*) AS total, sum(created_at > ?) AS week FROM entries WHERE guild_id = ? AND status = 'published' GROUP BY kind").all(Date.now() - 604_800_000, guild.id);
        const names: Record<string, string> = { confession: say('Murmures', 'Murmurs'), reply: say('Échos', 'Echoes'), poll: say('Sondages', 'Polls') };
        const history = db.prepare('SELECT actor_id, fields, at FROM settings_history WHERE guild_id = ? ORDER BY id DESC LIMIT 10').all(guild.id);
        embed.addFields({ name: say('Publiés', 'Published'), value: stats.map((r) => `**${names[String(r.kind)]}** : ${r.total} (${r.week} ${say('en 7 jours', 'in 7 days')})`).join('\n') || say('Rien pour l’instant.', 'Nothing yet.') },
          { name: say('Dernières modifications', 'Latest changes'), value: cut(history.map((r) => `${relative(Number(r.at))} <@${r.actor_id}> ${cut(String(r.fields).replaceAll(',', ', '), 60)}`).join('\n') || say('Aucune.', 'None.'), 1024) });
        rows.push(row(button('export', say('Exporter les réglages', 'Export settings'), ButtonStyle.Primary), button('form', say('Importer', 'Import'), ButtonStyle.Secondary, 'import'), ...(whole.advanced ? [button('ask', say('Effacer les réglages par salon', 'Clear channel settings'), ButtonStyle.Danger, 'channels')] : [])));
        break;
      }
      case 'developer': {
        const state = getState(db), count = new Map(db.prepare("SELECT guild_id, count(*) AS n FROM entries WHERE status = 'published' GROUP BY guild_id").all().map((r) => [String(r.guild_id), Number(r.n)]));
        const servers = [...client.guilds.cache.values()].map((g) => `**${g.name}** (${g.id}) : ${g.memberCount} ${say('membres', 'members')}, ${count.get(g.id) ?? 0} ${say('publiés', 'published')}`);
        embed.setDescription(cut(`**${say('Statut', 'Status')}** : ${state.activity || say('aucun', 'none')} (${state.presence})\n\n${servers.join('\n')}`, 4000));
        rows.push(row(button('pause', state.paused ? say('Reprendre les envois partout', 'Resume messages everywhere') : say('Mettre en pause partout', 'Pause everywhere'), state.paused ? ButtonStyle.Success : ButtonStyle.Danger), button('form', say('Statut du bot', 'Bot status'), ButtonStyle.Primary, 'status'), button('sync', say('Renvoyer les commandes', 'Send commands again')), button('form', say('Quitter un serveur', 'Leave a server'), ButtonStyle.Danger, 'leave')));
        blockRows(EVERYWHERE);
        break;
      }
      case 'appeals': ticketRows(EVERYWHERE); break;
    }
    if (!embed.data.description && !embed.data.fields) embed.setDescription(say(hintFr, hintEn));
    return { content: c.notice ? cut(c.notice, 2000) : '', embeds: [embed], components: rows, allowedMentions: { parse: [] as never[] } };
  }

  // ---- Formulaires ----
  function form(name: string, page: Page, scope: string, guildId: string): ModalBuilder {
    const say = sayFor(guildId), s = getSettings(db, guildId, scope), state = getState(db);
    const modal = new ModalBuilder().setCustomId(`cfg:save:${page}:${scope || '0'}:${name}`);
    const text = (key: string, label: string, value: string, max: number, long = false, required = false) => {
      if (value.length > max) throw new SettingsError(label, say('trop long pour Discord, modifie-le dans le dashboard.', 'too long for Discord, edit it in the dashboard.'));
      const input = new TextInputBuilder().setCustomId(key).setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short).setMaxLength(max).setRequired(required);
      if (value) input.setValue(value);
      modal.addLabelComponents(new LabelBuilder().setLabel(label).setTextInputComponent(input));
    };
    const choice = (key: string, label: string, options: [string, string][], current: string) => modal.addLabelComponents(new LabelBuilder().setLabel(label).setStringSelectMenuComponent(new StringSelectMenuBuilder().setCustomId(key).addOptions(options.map(([value, l]) => ({ value, label: l, default: value === current })))));
    const file = (key: string, label: string, required = false) => modal.addLabelComponents(new LabelBuilder().setLabel(label).setFileUploadComponent(new FileUploadBuilder().setCustomId(key).setRequired(required).setMaxValues(1)));
    switch (name) {
      case 'filter':
        modal.setTitle(say('Filtre, un terme par ligne', 'Filter, one term per line'));
        text('filterWords', say('Mots entiers', 'Whole words'), s.filterWords.join('\n'), 4000, true);
        text('filterFragments', say('Morceaux de mots', 'Parts of words'), s.filterFragments.join('\n'), 4000, true);
        text('filterPatterns', say('Expressions régulières', 'Regular expressions'), s.filterPatterns.join('\n'), 4000, true);
        choice('filterAction', say('Quand un terme est trouvé', 'When a term is found'), [['reject', say('Refuser le message', 'Refuse the message')], ['review', say('L’envoyer en relecture', 'Send it to review')], ['mask', say('Masquer le terme', 'Mask the term')]], s.filterAction);
        break;
      case 'limits':
        modal.setTitle(say('Rythme et anti-raid', 'Pace and raid limit'));
        text('cooldownSeconds', say('Attente entre deux envois (30m, 2h, 1j, 0)', 'Wait between messages (30m, 2h, 1d, 0)'), duration(s.cooldownSeconds), 12);
        text('minAccountAgeSeconds', say('Âge minimum du compte (1j, 0 = aucun)', 'Minimum account age (1d, 0 = none)'), duration(s.minAccountAgeSeconds), 12);
        text('burstLimit', say('Messages par 10 minutes (0 = sans limite)', 'Messages per 10 minutes (0 = no limit)'), String(s.burstLimit), 6);
        break;
      case 'try': modal.setTitle(say('Essayer le filtre', 'Try the filter')); text('sample', say('Texte d’essai, rien n’est publié', 'Sample text, nothing is published'), '', 1500, true, true); break;
      case 'webhook': modal.setTitle(say('Webhook de logs', 'Log webhook')); text('url', say('Adresse du webhook', 'Webhook address'), '', 300, false, true); break;
      case 'wording':
        modal.setTitle(say('Titres et couleur', 'Titles and colour'));
        text('confessionTitle', say('Titre des murmures', 'Murmur title'), s.confessionTitle, 150, false, true);
        text('replyTitle', say('Titre des échos', 'Echo title'), s.replyTitle, 150, false, true);
        text('footer', say('Pied de message (vide = aucun)', 'Footer (empty = none)'), s.footer, 1500, true);
        text('color', say('Couleur #RRGGBB (vide = au hasard)', 'Colour #RRGGBB (empty = random)'), s.color, 7);
        break;
      case 'colors':
        modal.setTitle(say('Couleurs et image', 'Colours and image'));
        text('palette', say('Couleurs au hasard, une par ligne', 'Random colours, one per line'), s.palette.join('\n'), 200, true);
        text('replyColor', say('Couleur des échos (vide = comme les murmures)', 'Echo colour (empty = same as murmurs)'), s.replyColor, 7);
        text('bannerUrl', say('Image en https:// (vide = aucune)', 'Image, https:// (empty = none)'), s.bannerUrl, 500);
        break;
      case 'panel':
        modal.setTitle(say('Panneau de boutons', 'Button panel'));
        text('panelTitle', say('Titre (vide = celui de Murmure)', 'Title (empty = Murmure’s own)'), s.panelTitle, 200);
        text('panelText', say('Texte (vide = celui de Murmure)', 'Text (empty = Murmure’s own)'), s.panelText, 2000, true);
        break;
      case 'confess': case 'poll': case 'reply':
        modal.setTitle(say('Bouton', 'Button'));
        text('label', say('Texte (vide = caché)', 'Text (empty = hidden)'), s[`${name}Label`], 80);
        choice('style', say('Couleur', 'Colour'), BUTTON_STYLES.map((v) => [v, { primary: say('Bleu', 'Blue'), secondary: say('Gris', 'Grey'), success: say('Vert', 'Green'), danger: say('Rouge', 'Red') }[v]]), s[`${name}Style`]);
        break;
      case 'aliases':
        modal.setTitle(say('Autres noms, un par ligne', 'Other names, one per line'));
        text('confessAliases', say('En plus de /confess', 'Besides /confess'), s.confessAliases.join('\n'), 1000, true);
        text('replyAliases', say('En plus de /reply', 'Besides /reply'), s.replyAliases.join('\n'), 1000, true);
        break;
      case 'profile':
        modal.setTitle(say('Profil sur ce serveur', 'Profile on this server'));
        text('nick', say('Pseudo (vide = celui du bot)', 'Nickname (empty = the bot’s own)'), client.guilds.cache.get(guildId)?.members.me?.nickname ?? '', 32);
        text('bio', say('Bio (vide = inchangée)', 'Bio (empty = unchanged)'), '', 190, true);
        file('avatar', say('Avatar, moins de 7 Mo', 'Avatar, under 7 MB')); file('banner', say('Bannière, moins de 7 Mo', 'Banner, under 7 MB'));
        break;
      case 'import': modal.setTitle(say('Importer des réglages', 'Import settings')); file('file', say('Fichier exporté par Murmure', 'File exported by Murmure'), true); break;
      case 'status':
        modal.setTitle(say('Statut du bot', 'Bot status'));
        text('activity', say('Phrase (vide = aucune)', 'Line (empty = none)'), state.activity, 128);
        choice('presence', say('Présence', 'Presence'), PRESENCES.map((v) => [v, { online: say('En ligne', 'Online'), idle: say('Absent', 'Idle'), dnd: say('Ne pas déranger', 'Do not disturb'), invisible: 'Invisible' }[v]]), state.presence);
        break;
      case 'leave': modal.setTitle(say('Quitter un serveur', 'Leave a server')); text('server', say('Identifiant du serveur', 'Server ID'), '', 20, false, true); text('name', say('Son nom exact, pour confirmer', 'Its exact name, to confirm'), '', 100, false, true); break;
      default: throw new SettingsError(name, say('formulaire inconnu.', 'unknown form.'));
    }
    return modal;
  }
  async function download(file: Attachment): Promise<Buffer> {
    const res = await fetch(file.url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error('download');
    return Buffer.from(await res.arrayBuffer());
  }
  async function image(file: Attachment | undefined, say: Say): Promise<Buffer | undefined> {
    if (!file) return undefined;
    if (file.size > IMAGE_LIMIT || !/^image\/(png|jpeg|gif|webp)/.test(file.contentType ?? '')) throw new SettingsError(file.name, say('choisis une image PNG, JPEG, GIF ou WebP de moins de 7 Mo.', 'choose a PNG, JPEG, GIF or WebP image under 7 MB.'));
    return download(file);
  }

  // ---- Réponses ----
  const show = (i: Click | Form, c: Context) => (i.deferred ? i.editReply(render(c)) : i.update(render(c)));
  /** Message à part, sans toucher au panneau. */
  const whisper = (i: Command | Click | Form, content: string) => {
    const message = { content: cut(content, 2000), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } } as const;
    return i.deferred || i.replied ? i.followUp(message) : i.reply(message);
  };
  async function guard(i: Command | Click | Form, job: () => Promise<unknown>): Promise<unknown> {
    try { return await job(); }
    catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      return whisper(i, `**${error.field}** : ${error.message}`);
    }
  }
  const manages = (i: Command | Click | Form) => i.member.permissions.has(PermissionFlagsBits.ManageGuild);
  const refuse = (i: Command | Click | Form) => whisper(i, t(getSettings(db, i.guildId).locale, 'no.staff'));

  /** Relit les droits et l'emplacement à chaque clic : un ancien panneau ne donne aucun accès. */
  async function open(i: Click | Form) {
    const [, action = '', rawPage = '', rawScope = '0', ...args] = i.customId.split(':');
    const developer = await isDeveloper(i.user.id), page = PAGES.find((p) => p === rawPage);
    if (!page || !(developer || manages(i)) || (DEVELOPER_ONLY.includes(page) && !developer)) return null;
    const s = getSettings(db, i.guildId), scope = rawScope !== '0' && PER_CHANNEL.includes(page) ? rawScope : '';
    const say = sayFor(i.guildId);
    if (scope && !(s.advanced && s.channels.includes(scope))) throw new SettingsError(say('Salon', 'Channel'), say('ce salon n’a plus de réglages à part. Rouvre `/config`.', 'this channel no longer has its own settings. Open `/config` again.'));
    const context: Context = { guild: i.guild, page, scope, developer };
    const save = (patch: Patch) => {
      if (scope && Object.keys(patch).some((k) => GUILD_WIDE.includes(k))) throw new SettingsError(say('Salon', 'Channel'), say('ce réglage vaut pour tout le serveur.', 'this setting applies to the whole server.'));
      checkPatterns(patch);
      saveSettings(db, i.guildId, patch, i.user.id, scope);
      note(i.guildId, i.user.id, `/config, ${page}`);
    };
    const saved = () => `${mark('yes', '✅')} ${sayFor(i.guildId)('Enregistré', 'Saved')}`;
    return { action, args, context, say, save, saved, where: page === 'developer' || page === 'appeals' ? EVERYWHERE : i.guildId };
  }

  async function click(i: Click): Promise<unknown> {
    const o = await open(i);
    if (!o) return refuse(i);
    const { action, args, context, say, save, saved, where } = o, key = args[0] ?? '', s = getSettings(db, i.guildId, context.scope);
    const values = i.isAnySelectMenu() ? i.values : [];
    const done = (notice = saved()) => show(i, { ...context, notice });
    switch (action) {
      case 'go': return show(i, { ...context, page: PAGES.find((p) => p === values[0]) ?? 'home' });
      case 'scope': return show(i, { ...context, scope: values[0] === '0' ? '' : (values[0] ?? '') });
      case 'back': return show(i, context);
      case 'toggle': {
        const name = TOGGLES.find((x) => x === key);
        if (name) save({ [name]: !s[name] });
        return done();
      }
      case 'language': save({ locale: s.locale === 'fr' ? 'en' : 'fr' }); return done();
      case 'pick': {
        if (key === 'reviewChannel' || key === 'logChannel' || key === 'oldButtons' || key === 'textStyle') save({ [key]: values[0] ?? '' } as Patch);
        else if (['channels', 'allowedRoles', 'deniedRoles', 'exemptRoles', 'exemptUsers', 'logFields', 'logEvents'].includes(key)) save({ [key]: [...values] } as Patch);
        return done();
      }
      case 'form': {
        if ((key === 'status' || key === 'leave') !== (context.page === 'developer')) return refuse(i);
        return i.showModal(form(key, context.page, context.scope, i.guildId));
      }
      case 'panel': {
        const buttons = channelButtons(s).filter((b) => b.action !== 'reply');
        if (!s.channels.length || !buttons.length) return whisper(i, t(s.locale, buttons.length ? 'no.channel' : 'no.disabled'));
        await i.deferUpdate();
        const target = await textChannel(client, i.channelId);
        const embed = new EmbedBuilder().setTitle(`${mark('hidden')} ${s.panelTitle || t(s.locale, 'panel.title')}`.trim()).setDescription(s.panelText || t(s.locale, 'panel.text')).setColor(s.color ? Number.parseInt(s.color.slice(1), 16) : 0x2ba8ff);
        if (s.bannerUrl) embed.setImage(s.bannerUrl);
        await target.send({ embeds: [embed], components: [buttonRow(buttons)] });
        return done(`${mark('yes', '✅')} ${t(s.locale, 'ok.panel', { channel: `<#${target.id}>` })}`);
      }
      case 'restore': {
        await i.deferUpdate();
        const n = await publisher.restoreButtons(i.guildId, 20);
        return done(`${mark('yes', '✅')} ${say(`Boutons mis à jour sous ${n} message(s).`, `Buttons updated under ${n} message(s).`)}`);
      }
      case 'test': {
        await i.deferUpdate();
        const results = await sendLog(i.guildId, { name: 'settings', moderatorId: i.user.id, detail: 'Test' }, s, true);
        return done(results.map((r) => `${r.error ? mark('warn', '⚠️') : mark('yes', '✅')} ${r.target === 'webhook' ? 'Webhook' : say('Salon', 'Channel')} : ${r.error ?? say('reçu', 'received')}`).join('\n') || say('Choisis d’abord un salon ou un webhook.', 'Choose a channel or a webhook first.'));
      }
      case 'unhook':
        save({ logWebhookSealed: '' });
        db.prepare("DELETE FROM deliveries WHERE guild_id = ? AND target = 'webhook'").run(i.guildId);
        return done();
      case 'images':
        await i.deferUpdate();
        await i.guild.members.editMe({ avatar: null, banner: null });
        return done();
      case 'block': {
        const user = values[0];
        if (user) addBlock(db, where, { fingerprint: vault.fingerprint(where, user), userId: user });
        if (where === i.guildId) void sendLog(i.guildId, { name: 'block', moderatorId: i.user.id, detail: `<@${user}>` }, s).catch(() => {});
        return done(`${mark('yes', '✅')} ${t(s.locale, 'ok.blocked')}`);
      }
      case 'unblock':
        removeBlock(db, where, { id: Number(values[0]) || 0 });
        if (where === i.guildId) void sendLog(i.guildId, { name: 'block', moderatorId: i.user.id, detail: t(s.locale, 'ok.unblocked') }, s).catch(() => {});
        return done(`${mark('yes', '✅')} ${t(s.locale, 'ok.unblocked')}`);
      case 'ask': {
        // Deux effacements définitifs : un second clic est demandé.
        const at = `${context.page}:0`;
        return i.update({ content: key === 'clear' ? say('Lever **tous** les blocages de ce serveur ?', 'Lift **every** block on this server?') : say('Effacer **tous** les réglages propres aux salons ? Ils suivront le serveur.', 'Clear **every** channel’s own settings? They will follow the server.'), embeds: [], components: [row(new ButtonBuilder().setCustomId(`cfg:sure:${at}:${key}`).setLabel(say('Confirmer', 'Confirm')).setStyle(ButtonStyle.Danger), new ButtonBuilder().setCustomId(`cfg:back:${at}`).setLabel(say('Annuler', 'Cancel')).setStyle(ButtonStyle.Secondary))] });
      }
      case 'sure':
        if (key === 'clear') clearBlocks(db, i.guildId);
        else if (key === 'channels') db.prepare("DELETE FROM settings WHERE guild_id = ? AND channel_id <> ''").run(i.guildId);
        note(i.guildId, i.user.id, `/config, ${key}`);
        return done();
      case 'ticket': settleTicket(db, where, args[0], args[1]); return done();
      case 'export': return i.reply({ content: say('Sans le webhook ni les membres masqués.', 'Without the webhook or hidden members.'), files: [new AttachmentBuilder(Buffer.from(JSON.stringify(exportSettings(db, i.guildId), null, 2)), { name: 'murmure.json' })], flags: MessageFlags.Ephemeral });
      case 'pause': case 'sync':
        if (context.page !== 'developer') return refuse(i);
        setState(db, action === 'pause' ? { paused: !getState(db).paused } : { resync: Date.now() });
        return done(action === 'pause' ? saved() : `${mark('yes', '✅')} ${say('Commandes renvoyées dans les 15 secondes. Recharge ensuite Discord avec Ctrl+R.', 'Commands sent within 15 seconds. Then reload Discord with Ctrl+R.')}`);
      default: return whisper(i, t(s.locale, 'no.expired'));
    }
  }

  async function submit(i: Form): Promise<unknown> {
    const o = await open(i);
    if (!o) return refuse(i);
    const { args, context, say, save, saved } = o, name = args[0] ?? '';
    const text = (key: string) => i.fields.getTextInputValue(key).trim();
    const pick = (key: string) => i.fields.getStringSelectValues(key)[0] ?? '';
    const file = (key: string) => i.fields.getUploadedFiles(key)?.first();
    const done = (notice = saved()) => show(i, { ...context, notice });
    if ((name === 'status' || name === 'leave') !== (context.page === 'developer')) return refuse(i);
    switch (name) {
      case 'filter': save({ filterWords: lines(text('filterWords')), filterFragments: lines(text('filterFragments')), filterPatterns: lines(text('filterPatterns')), filterAction: pick('filterAction') as GuildSettings['filterAction'] }); return done();
      case 'limits': {
        const seconds = (key: string, label: string) => {
          const value = parseDuration(text(key));
          if (value === null) throw new SettingsError(label, say('écris par exemple 30m, 2h, 1j ou 0.', 'write for example 30m, 2h, 1d or 0.'));
          return value;
        };
        if (!/^\d*$/.test(text('burstLimit'))) throw new SettingsError(say('Limite', 'Limit'), say('écris un nombre, ou 0.', 'write a number, or 0.'));
        save({ cooldownSeconds: seconds('cooldownSeconds', say('Attente', 'Wait')), minAccountAgeSeconds: seconds('minAccountAgeSeconds', say('Âge du compte', 'Account age')), burstLimit: Number(text('burstLimit')) });
        return done();
      }
      case 'try': {
        const r = applyFilter(text('sample'), getSettings(db, i.guildId, context.scope));
        return done({ pass: say('✅ Ce texte serait publié.', '✅ This text would be published.'), reject: say('⛔ Ce texte serait refusé.', '⛔ This text would be refused.'), review: say('👀 Ce texte irait en relecture.', '👀 This text would go to review.'), mask: `${say('Ce texte deviendrait', 'This text would become')} : ${r.text}` }[r.action]);
      }
      case 'webhook': {
        const ref = parseWebhookUrl(text('url'));
        if (!ref) throw new SettingsError('Webhook', say('colle une adresse qui commence par https://discord.com/api/webhooks/.', 'paste an address starting with https://discord.com/api/webhooks/.'));
        save({ logWebhookSealed: vault.seal(`https://discord.com/api/webhooks/${ref.id}/${ref.token}`) });
        return done(`${mark('yes', '✅')} ${say('Webhook enregistré. Vérifie-le avec « Envoyer un test ».', 'Webhook saved. Check it with “Send a test”.')}`);
      }
      case 'wording':
        if (!text('confessionTitle') || !text('replyTitle')) throw new SettingsError(say('Titre', 'Title'), say('il ne peut pas être vide.', 'it cannot be empty.'));
        save({ confessionTitle: text('confessionTitle'), replyTitle: text('replyTitle'), footer: text('footer'), color: text('color') });
        return done();
      case 'colors': save({ palette: lines(text('palette')), replyColor: text('replyColor'), bannerUrl: text('bannerUrl') }); return done();
      case 'panel': save({ panelTitle: text('panelTitle'), panelText: text('panelText') }); return done();
      case 'confess': case 'poll': case 'reply': save({ [`${name}Label`]: text('label'), [`${name}Style`]: pick('style') } as Patch); return done();
      case 'aliases': {
        const read = (key: string) => lines(text(key)).map((x) => x.replace(/^\//, '').toLowerCase());
        const confess = read('confessAliases'), reply = read('replyAliases'), all = [...confess, ...reply];
        const taken = all.find((x, n) => BUILT_IN.has(x) || all.indexOf(x) !== n);
        if (taken) throw new SettingsError(`/${taken}`, say('ce nom est déjà pris.', 'this name is already taken.'));
        save({ confessAliases: confess, replyAliases: reply });
        return done(`${mark('yes', '✅')} ${say('Enregistré. Les noms apparaissent dans les 15 secondes.', 'Saved. The names appear within 15 seconds.')}`);
      }
      case 'profile': {
        await i.deferUpdate();
        const avatar = await image(file('avatar'), say), banner = await image(file('banner'), say);
        try { await i.guild.members.editMe({ nick: text('nick') || null, ...(text('bio') && { bio: text('bio') }), ...(avatar && { avatar }), ...(banner && { banner }) }); }
        catch { return done(`${mark('warn', '⚠️')} ${say('Discord a refusé ce profil. Vérifie les images et la permission de changer de pseudo.', 'Discord refused this profile. Check the images and the nickname permission.')}`); }
        return done();
      }
      case 'import': {
        const given = file('file');
        if (!given || given.size > IMPORT_LIMIT) throw new SettingsError(say('Fichier', 'File'), say('choisis un export Murmure.', 'choose a Murmure export.'));
        await i.deferUpdate();
        try { importSettings(db, i.guildId, (await download(given)).toString('utf8'), i.user.id); }
        catch (error) { if (error instanceof SyntaxError) return done(`${mark('warn', '⚠️')} ${say('Ce fichier n’est pas un export Murmure.', 'This file is not a Murmure export.')}`); throw error; }
        note(i.guildId, i.user.id, '/config, import');
        return done();
      }
      case 'status': setState(db, { activity: text('activity'), presence: (PRESENCES.find((p) => p === pick('presence')) ?? 'online') as AppState['presence'] }); return done();
      case 'leave': {
        const target = client.guilds.cache.get(text('server'));
        if (!target || target.name.trim() !== text('name')) throw new SettingsError(say('Nom', 'Name'), say('il ne correspond pas : Murmure reste sur ce serveur.', 'it does not match: Murmure stays on that server.'));
        // Répondre avant de partir : c'est peut-être le serveur actuel.
        await done(`${mark('yes', '✅')} ${say(`Murmure quitte ${target.name}. Ses réglages sont conservés.`, `Murmure is leaving ${target.name}. Its settings are kept.`)}`);
        return target.leave();
      }
      default: return whisper(i, t(getSettings(db, i.guildId).locale, 'no.expired'));
    }
  }

  return {
    render,
    command: (i: Command) => guard(i, async () => {
      const developer = await isDeveloper(i.user.id);
      if (!developer && !manages(i)) return refuse(i);
      return i.reply({ ...render({ guild: i.guild, page: 'home', scope: '', developer }), flags: MessageFlags.Ephemeral });
    }),
    click: (i: Click) => guard(i, () => click(i)),
    submit: (i: Form) => guard(i, () => submit(i)),
  };
}
