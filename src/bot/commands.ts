import { ApplicationCommandType, ChannelType, ContextMenuCommandBuilder, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder, type RESTPostAPIContextMenuApplicationCommandsJSONBody as MenuJson, type RESTPostAPIChatInputApplicationCommandsJSONBody as Json } from 'discord.js';
import type { GuildSettings } from '../core/settings.ts';

const cmd = (name: string, en: string, fr: string) => new SlashCommandBuilder().setName(name).setDescription(en).setDescriptionLocalizations({ fr }).setContexts(InteractionContextType.Guild);
type Opt = { setName(n: string): Opt; setDescription(d: string): Opt; setDescriptionLocalizations(l: { fr: string }): Opt };
const opt = <T>(o: T, name: string, en: string, fr: string): T => (o as unknown as Opt).setName(name).setDescription(en).setDescriptionLocalizations({ fr }) as unknown as T;

function confess(name: string) {
  return cmd(name, 'Write an anonymous murmur', 'Écrire un murmure anonyme')
    .addChannelOption((o) => opt(o, 'channel', 'Where to publish it', 'Où le publier').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement));
}
function reply(name: string) {
  return cmd(name, 'Answer a murmur anonymously', 'Répondre à un murmure anonymement')
    .addStringOption((o) => opt(o, 'link', 'Message link or number', 'Lien du message ou numéro').setRequired(true));
}

export function globalCommands(): Json[] {
  const link = ['link', 'Message link or number', 'Lien du message ou numéro'] as const;
  const reason = ['reason', 'Reason', 'Motif'] as const;
  return [
    confess('confess'), reply('reply'),
    cmd('poll', 'Start an anonymous poll', 'Lancer un sondage anonyme').addChannelOption((o) => opt(o, 'channel', 'Where to publish it', 'Où le publier').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)),
    cmd('delete', 'Delete one of your messages', 'Supprimer un de tes messages').addStringOption((o) => opt(o, ...link).setRequired(true)),
    cmd('report', 'Report a murmur to staff', 'Signaler un murmure à l’équipe').addStringOption((o) => opt(o, ...link).setRequired(true)).addStringOption((o) => opt(o, ...reason).setMaxLength(500)),
    cmd('appeal', 'Contest a block', 'Contester un blocage').addStringOption((o) => opt(o, 'message', 'Your explanation', 'Ton explication').setRequired(true).setMaxLength(1000)),
    cmd('notify', 'Be told when someone answers you', 'Être prévenu quand on te répond'),
    cmd('checklogs', 'See whether staff can identify you', 'Savoir si l’équipe peut t’identifier'),
    cmd('help', 'How Murmure works', 'Comment fonctionne Murmure'),
    cmd('remove', 'Delete a murmur as staff', 'Supprimer un murmure en tant qu’équipe').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers).addStringOption((o) => opt(o, ...link).setRequired(true)),
    cmd('lock', 'Close or reopen a murmur to answers', 'Fermer ou rouvrir un murmure aux réponses').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers).addStringOption((o) => opt(o, ...link).setRequired(true)),
    cmd('confessban', 'Manage blocks', 'Gérer les blocages').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
      .addSubcommand((s) => opt(s, 'user', 'Block a member', 'Bloquer un membre').addUserOption((o) => opt(o, 'user', 'Member', 'Membre').setRequired(true)).addIntegerOption((o) => opt(o, 'days', 'Days, empty = permanent', 'Jours, vide = définitif').setMinValue(1).setMaxValue(3650)).addStringOption((o) => opt(o, ...reason).setMaxLength(300)))
      .addSubcommand((s) => opt(s, 'confession', 'Block the author of a murmur', 'Bloquer l’auteur d’un murmure').addStringOption((o) => opt(o, ...link).setRequired(true)).addIntegerOption((o) => opt(o, 'days', 'Days, empty = permanent', 'Jours, vide = définitif').setMinValue(1).setMaxValue(3650)).addStringOption((o) => opt(o, ...reason).setMaxLength(300)))
      .addSubcommand((s) => opt(s, 'list', 'See active blocks', 'Voir les blocages actifs'))
      .addSubcommand((s) => opt(s, 'clear', 'Lift every block', 'Lever tous les blocages')),
    cmd('confessunban', 'Lift a block', 'Lever un blocage').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
      .addSubcommand((s) => opt(s, 'user', 'By member', 'Par membre').addUserOption((o) => opt(o, 'user', 'Member', 'Membre').setRequired(true)))
      .addSubcommand((s) => opt(s, 'confession', 'By murmur', 'Par murmure').addStringOption((o) => opt(o, ...link).setRequired(true))),
    cmd('config', 'Set up Murmure', 'Régler Murmure').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .addSubcommand((s) => opt(s, 'show', 'See the main settings', 'Voir les réglages principaux'))
      .addSubcommand((s) => opt(s, 'channel-add', 'Open a channel to murmurs', 'Ouvrir un salon aux murmures').addChannelOption((o) => opt(o, 'channel', 'Channel', 'Salon').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
      .addSubcommand((s) => opt(s, 'channel-remove', 'Close a channel to murmurs', 'Fermer un salon aux murmures').addChannelOption((o) => opt(o, 'channel', 'Channel', 'Salon').setRequired(true)))
      .addSubcommand((s) => opt(s, 'review', 'Read messages before they appear', 'Relire avant publication').addChannelOption((o) => opt(o, 'channel', 'Empty = off', 'Vide = désactivé').addChannelTypes(ChannelType.GuildText)).addBooleanOption((o) => opt(o, 'anonymous', 'Hide authors from staff', 'Cacher les auteurs à l’équipe')))
      .addSubcommand((s) => opt(s, 'panel', 'Post permanent buttons', 'Poser des boutons permanents').addChannelOption((o) => opt(o, 'channel', 'Empty = here', 'Vide = ici').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
      .addSubcommand((s) => opt(s, 'logs', 'Choose the log channel', 'Choisir le salon de logs').addChannelOption((o) => opt(o, 'channel', 'Empty = off', 'Vide = désactivé').addChannelTypes(ChannelType.GuildText))),
  ].map((c) => c.toJSON());
}

/** Actions du clic droit sur un message. */
export const MENUS = { reply: ['Echo back', 'Faire écho'], report: ['Report murmur', 'Signaler le murmure'], remove: ['Delete murmur', 'Supprimer le murmure'], block: ['Block author', 'Bloquer l’auteur'] } as const;
export type MenuAction = keyof typeof MENUS;
export function contextCommands(): MenuJson[] {
  return (Object.keys(MENUS) as MenuAction[]).map((action) => {
    const [name, fr] = MENUS[action];
    const menu = new ContextMenuCommandBuilder().setName(name).setNameLocalizations({ fr }).setType(ApplicationCommandType.Message).setContexts(InteractionContextType.Guild);
    if (action === 'remove' || action === 'block') menu.setDefaultMemberPermissions(PermissionFlagsBits.KickMembers);
    return menu.toJSON() as MenuJson;
  });
}
export const menuAction = (name: string) => (Object.keys(MENUS) as MenuAction[]).find((a) => MENUS[a][0] === name);

export const BUILT_IN = new Set(globalCommands().map((c) => c.name));

/** Alias d'un serveur : jamais un nom déjà pris, jamais deux fois le même. */
export function aliasCommands(s: Pick<GuildSettings, 'confessAliases' | 'replyAliases'>): Json[] {
  const seen = new Set(BUILT_IN);
  const fresh = (name: string) => !seen.has(name) && Boolean(seen.add(name));
  return [...s.confessAliases.filter(fresh).map((n) => confess(n).toJSON()), ...s.replyAliases.filter(fresh).map((n) => reply(n).toJSON())];
}

export function resolveCommand(name: string, s: Pick<GuildSettings, 'confessAliases' | 'replyAliases'>): string {
  if (BUILT_IN.has(name)) return name;
  if (s.confessAliases.includes(name)) return 'confess';
  return s.replyAliases.includes(name) ? 'reply' : name;
}
