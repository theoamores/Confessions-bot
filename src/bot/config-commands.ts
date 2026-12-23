import type { RESTPostAPIChatInputApplicationCommandsJSONBody as Json } from 'discord.js';

// Types d'options de Discord.
const SUB = 1, TEXT = 3, INT = 4, BOOL = 5, USER = 6, CHANNEL = 7, ROLE = 8, FILE = 11;
type Extra = Record<string, unknown>;
const o = (type: number, name: string, en: string, fr: string, extra: Extra = {}) => ({ type, name, description: en, description_localizations: { fr }, ...extra });
const sub = (name: string, en: string, fr: string, ...options: Extra[]) => o(SUB, name, en, fr, { options });
const pick = (...list: [value: string, en: string, fr: string][]) => ({ choices: list.map(([value, name, fr]) => ({ name, value, name_localizations: { fr } })) });
const must = { required: true }, rooms = { channel_types: [0, 5] };
const only = o(CHANNEL, 'only-in', 'Change this channel only', 'Régler ce salon seulement', rooms);
const adds = (what: string, quoi: string) => [o(TEXT, 'add', `${what} to add`, `${quoi} à ajouter`, { max_length: 300 }), o(TEXT, 'remove', `${what} to remove`, `${quoi} à retirer`, { max_length: 300 })];

const config = {
  name: 'config', description: 'Set up Murmure', description_localizations: { fr: 'Régler Murmure' }, contexts: [0], default_member_permissions: '32',
  options: [
    sub('show', 'See every setting', 'Voir tous les réglages', only),
    sub('channel-add', 'Open a channel to murmurs', 'Ouvrir un salon aux murmures', o(CHANNEL, 'channel', 'Channel', 'Salon', { ...must, ...rooms })),
    sub('channel-remove', 'Close a channel to murmurs', 'Fermer un salon aux murmures', o(CHANNEL, 'channel', 'Channel', 'Salon', must)),
    sub('channel-reset', 'Make a channel follow the server again', 'Refaire suivre au salon les réglages du serveur', o(CHANNEL, 'channel', 'Channel', 'Salon', must)),
    sub('panel', 'Post permanent buttons', 'Poser des boutons permanents', o(CHANNEL, 'channel', 'Empty = here', 'Vide = ici', rooms)),
    sub('restore-buttons', 'Put buttons back under past murmurs', 'Remettre les boutons sous les anciens murmures', o(INT, 'count', 'How many, 20 by default', 'Combien, 20 par défaut', { min_value: 1, max_value: 50 })),
    sub('general', 'Features and language', 'Fonctions et langue', o(BOOL, 'confessions', 'Murmurs and echoes', 'Murmures et échos'), o(BOOL, 'polls', 'Polls', 'Sondages'), o(BOOL, 'files', 'Images and files', 'Images et fichiers'),
      o(BOOL, 'auto-thread', 'Thread under every murmur', 'Fil sous chaque murmure'), o(BOOL, 'reply-notices', 'Direct message to authors when echoed', 'MP à l’auteur quand on lui fait écho'), o(TEXT, 'old-buttons', 'Buttons under older murmurs', 'Boutons sous les anciens murmures', pick(['all', 'All', 'Tous'], ['reply', 'Reply only', 'Répondre seulement'], ['none', 'None', 'Aucun'])), o(BOOL, 'per-channel', 'Allow settings per channel', 'Permettre des réglages par salon'), o(TEXT, 'language', 'Language', 'Langue', pick(['fr', 'French', 'Français'], ['en', 'English', 'Anglais'])), only),
    sub('limits', 'Pace and raid limit', 'Rythme et anti-raid', o(TEXT, 'cooldown', '30m, 2h, 1d or 0', '30m, 2h, 1j ou 0', { max_length: 12 }), o(TEXT, 'account-age', 'Minimum age: 1d, 0 = none', 'Âge minimum : 1j, 0 = aucun', { max_length: 12 }), o(INT, 'per-10-minutes', 'Messages per 10 min, 0 = no limit', 'Messages par 10 min, 0 = sans limite', { min_value: 0, max_value: 10000 }), only),
    sub('roles', 'Who can write, who is hidden', 'Qui peut écrire, qui est masqué', o(TEXT, 'list', 'List', 'Liste', { ...must, ...pick(['allowedRoles', 'Allowed to write', 'Autorisés à écrire'], ['deniedRoles', 'Not allowed to write', 'Exclus'], ['exemptRoles', 'Hidden in the log channel', 'Masqués dans le salon de logs']) }), o(ROLE, 'add', 'Role to add', 'Rôle à ajouter'), o(ROLE, 'remove', 'Role to remove', 'Rôle à retirer'), only),
    sub('hide-member', 'Hide a member in the log channel', 'Masquer un membre dans le salon de logs', o(USER, 'user', 'Member', 'Membre', must), o(BOOL, 'hidden', 'No = show again', 'Non = afficher à nouveau', must)),
    sub('filter', 'Blocked terms', 'Termes filtrés', o(TEXT, 'action', 'When a term is found', 'Quand un terme est trouvé', pick(['reject', 'Refuse', 'Refuser'], ['review', 'Send to review', 'Envoyer en relecture'], ['mask', 'Mask', 'Masquer'])),
      o(TEXT, 'list', 'List to edit', 'Liste à modifier', pick(['filterWords', 'Whole words', 'Mots entiers'], ['filterFragments', 'Parts of words', 'Morceaux de mots'], ['filterPatterns', 'Regular expressions', 'Expressions régulières'])), ...adds('Term', 'Terme'), only),
    sub('filter-test', 'Try the filter', 'Essayer le filtre', o(TEXT, 'text', 'Sample text', 'Texte d’essai', { ...must, max_length: 1500 }), only),
    sub('review', 'Read messages before they appear', 'Relire avant publication', o(BOOL, 'enabled', 'Turn review on or off', 'Activer ou couper'), o(CHANNEL, 'channel', 'Review channel', 'Salon de relecture', { channel_types: [0] }), o(BOOL, 'anonymous', 'Hide authors during review', 'Cacher les auteurs à la relecture'), only),
    sub('logs', 'Log channel', 'Salon de logs', o(BOOL, 'enabled', 'Turn the log channel on or off', 'Activer ou couper le salon'), o(CHANNEL, 'channel', 'Log channel', 'Salon de logs', { channel_types: [0] }), only),
    sub('log-content', 'Choose what logs show', 'Choisir le contenu des logs', only),
    sub('webhook', 'Log webhook', 'Webhook de logs', o(TEXT, 'action', 'Action', 'Action', { ...must, ...pick(['set', 'Set the address', 'Définir l’adresse'], ['remove', 'Remove', 'Retirer'], ['test', 'Test channel and webhook', 'Tester salon et webhook']) })),
    sub('messages', 'Titles, footer and colour', 'Titres, pied et couleur', o(TEXT, 'title', 'Murmur title', 'Titre des murmures', { max_length: 150 }), o(TEXT, 'reply-title', 'Echo title', 'Titre des échos', { max_length: 150 }), o(TEXT, 'footer', '- to remove', '- pour retirer', { max_length: 1500 }), o(TEXT, 'color', '#RRGGBB, - for random', '#RRGGBB, - pour au hasard', { max_length: 7 }), only),
    sub('button', 'Button text and colour', 'Texte et couleur des boutons', o(TEXT, 'button', 'Button', 'Bouton', { ...must, ...pick(['confess', 'Write', 'Écrire'], ['poll', 'Poll', 'Sondage'], ['reply', 'Reply', 'Répondre']) }), o(TEXT, 'text', '- to hide the button', '- pour cacher le bouton', { max_length: 80 }),
      o(TEXT, 'color', 'Colour', 'Couleur', pick(['primary', 'Blue', 'Bleu'], ['secondary', 'Grey', 'Gris'], ['success', 'Green', 'Vert'], ['danger', 'Red', 'Rouge'])), o(BOOL, 'under-replies', 'Reply button under echoes', 'Bouton Répondre sous les échos'), only),
    sub('alias', 'Other command names', 'Autres noms de commande', o(TEXT, 'command', 'Command', 'Commande', { ...must, ...pick(['confessAliases', '/confess', '/confess'], ['replyAliases', '/reply', '/reply']) }), ...adds('Name', 'Nom')),
    sub('profile', 'Bot profile on this server', 'Profil du bot sur ce serveur', o(TEXT, 'nickname', '- to reset', '- pour remettre à zéro', { max_length: 32 }), o(TEXT, 'bio', '- to reset', '- pour remettre à zéro', { max_length: 190 }), o(FILE, 'avatar', 'Image under 7 MB', 'Image de moins de 7 Mo'), o(FILE, 'banner', 'Image under 7 MB', 'Image de moins de 7 Mo'), o(BOOL, 'reset-images', 'Remove both images', 'Retirer les deux images')),
    sub('tickets', 'Reports and appeals', 'Signalements et contestations'),
    sub('stats', 'Published messages', 'Messages publiés'),
    sub('history', 'Latest changes', 'Dernières modifications'),
    sub('export', 'Download the settings', 'Télécharger les réglages'),
    sub('import', 'Load an export', 'Charger un export', o(FILE, 'file', 'Murmure JSON file', 'Fichier JSON de Murmure', must)),
  ],
};
const developer = {
  name: 'developer', description: 'Manage the whole bot (developer only)', description_localizations: { fr: 'Gérer tout le bot (développeur seulement)' }, contexts: [0], default_member_permissions: '8',
  options: [
    sub('status', 'Pause, status line and presence', 'Pause, phrase de statut et présence', o(BOOL, 'paused', 'Stop new messages everywhere', 'Arrêter les envois partout'), o(TEXT, 'text', 'Status line, - to remove', 'Phrase de statut, - pour retirer', { max_length: 128 }), o(TEXT, 'presence', 'Presence', 'Présence', pick(['online', 'Online', 'En ligne'], ['idle', 'Idle', 'Absent'], ['dnd', 'Do not disturb', 'Ne pas déranger'], ['invisible', 'Invisible', 'Invisible']))),
    sub('servers', 'Servers and activity', 'Serveurs et activité'),
    sub('block', 'Block someone on every server', 'Bloquer quelqu’un sur tous les serveurs', o(USER, 'user', 'Member', 'Membre', must), o(TEXT, 'reason', 'Reason', 'Motif', { max_length: 300 })),
    sub('unblock', 'Lift a global block', 'Lever un blocage général', o(USER, 'user', 'Member', 'Membre', must)),
    sub('blocks', 'Global blocks', 'Blocages généraux'),
    sub('appeals', 'Appeals against global blocks', 'Contestations de blocages généraux'),
    sub('sync', 'Send the commands to Discord again', 'Renvoyer les commandes à Discord'),
    sub('leave', 'Remove Murmure from a server', 'Retirer Murmure d’un serveur', o(TEXT, 'server-id', 'Server ID', 'Identifiant du serveur', { ...must, max_length: 20 }), o(TEXT, 'confirm-name', 'Its exact name', 'Son nom exact', { ...must, max_length: 100 })),
  ],
};
export const configCommands = (): Json[] => [config, developer] as unknown as Json[];
