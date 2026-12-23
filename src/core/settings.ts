import type { DatabaseSync } from 'node:sqlite';

export const LOG_FIELDS = ['mention', 'name', 'id', 'avatar', 'accountAge', 'joinedAt', 'text', 'attachments', 'channel', 'link', 'moderator'] as const;
export const LOG_EVENTS = ['confession', 'reply', 'poll', 'approved', 'rejected', 'removed', 'report', 'block', 'filter', 'settings'] as const;
export const BUTTON_STYLES = ['primary', 'secondary', 'success', 'danger'] as const;
export const TEXT_STYLES = ['plain', 'quote', 'italic', 'guillemets'] as const;
export type LogField = (typeof LOG_FIELDS)[number];
export type LogEventName = (typeof LOG_EVENTS)[number];
export type ButtonStyle = (typeof BUTTON_STYLES)[number];

export interface GuildSettings {
  locale: 'fr' | 'en';
  channels: string[];
  advanced: boolean;
  confessions: boolean;
  polls: boolean;
  attachments: boolean;
  autoThread: boolean;
  /** Message privé à l'auteur quand on lui répond ; chacun peut le couper pour soi. */
  replyNotices: boolean;
  /** Boutons laissés sous les confessions qui ne sont plus la dernière. */
  oldButtons: 'all' | 'reply' | 'none';
  /** Nombre maximum de messages par tranche de 10 minutes sur le serveur ; 0 = sans limite. */
  burstLimit: number;
  allowedRoles: string[];
  deniedRoles: string[];
  cooldownSeconds: number;
  minAccountAgeSeconds: number;
  reviewChannel: string;
  reviewAnonymous: boolean;
  filterWords: string[];
  filterFragments: string[];
  filterPatterns: string[];
  filterAction: 'reject' | 'review' | 'mask';
  logChannel: string;
  logWebhookSealed: string;
  logFields: LogField[];
  logEvents: LogEventName[];
  exemptUsers: string[];
  exemptRoles: string[];
  confessionTitle: string;
  replyTitle: string;
  footer: string;
  color: string;
  confessLabel: string;
  pollLabel: string;
  replyLabel: string;
  confessStyle: ButtonStyle;
  pollStyle: ButtonStyle;
  replyStyle: ButtonStyle;
  replyOnReplies: boolean;
  confessAliases: string[];
  replyAliases: string[];
  textStyle: (typeof TEXT_STYLES)[number];
  /** Couleurs tirées au hasard quand `color` est vide ; vide = couleurs de Murmure. */
  palette: string[];
  replyColor: string;
  bannerUrl: string;
  showNumber: boolean;
  showDate: boolean;
  titleIcon: boolean;
  buttonIcons: boolean;
  panelTitle: string;
  panelText: string;
}

export const DEFAULTS: Readonly<GuildSettings> = Object.freeze({
  locale: 'fr', channels: [], advanced: false, confessions: true, polls: true, attachments: true, autoThread: false, replyNotices: true, oldButtons: 'all', burstLimit: 0,
  allowedRoles: [], deniedRoles: [], cooldownSeconds: 0, minAccountAgeSeconds: 0,
  reviewChannel: '', reviewAnonymous: true,
  filterWords: [], filterFragments: [], filterPatterns: [], filterAction: 'reject',
  logChannel: '', logWebhookSealed: '', logFields: [...LOG_FIELDS], logEvents: [...LOG_EVENTS],
  exemptUsers: [], exemptRoles: [],
  confessionTitle: 'Murmure', replyTitle: 'Écho', footer: '', color: '',
  confessLabel: 'Murmurer', pollLabel: 'Sonder', replyLabel: 'Faire écho',
  confessStyle: 'success', pollStyle: 'secondary', replyStyle: 'secondary', replyOnReplies: true,
  confessAliases: [], replyAliases: [],
  textStyle: 'plain', palette: [], replyColor: '', bannerUrl: '', showNumber: true, showDate: false, titleIcon: true, buttonIcons: true, panelTitle: '', panelText: '',
} satisfies GuildSettings);

// Ces réglages n'ont de sens que pour le serveur entier.
const GUILD_ONLY: (keyof GuildSettings)[] = ['locale', 'channels', 'advanced', 'confessAliases', 'replyAliases', 'exemptUsers', 'exemptRoles'];
const LIMITS: Partial<Record<keyof GuildSettings, number>> = {
  confessionTitle: 150, replyTitle: 150, footer: 1500, confessLabel: 80, pollLabel: 80, replyLabel: 80,
  bannerUrl: 500, panelTitle: 200, panelText: 2000,
};
const IDS: (keyof GuildSettings)[] = ['channels', 'allowedRoles', 'deniedRoles', 'exemptUsers', 'exemptRoles'];
const CHOICES: Partial<Record<keyof GuildSettings, readonly string[]>> = {
  locale: ['fr', 'en'], textStyle: TEXT_STYLES, oldButtons: ['all', 'reply', 'none'], filterAction: ['reject', 'review', 'mask'], logFields: LOG_FIELDS, logEvents: LOG_EVENTS,
  confessStyle: BUTTON_STYLES, pollStyle: BUTTON_STYLES, replyStyle: BUTTON_STYLES,
};

export class SettingsError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

function validate(patch: Partial<GuildSettings>): void {
  for (const [name, value] of Object.entries(patch)) {
    const field = name as keyof GuildSettings;
    if (!Object.hasOwn(DEFAULTS, field)) throw new SettingsError(name, `Réglage inconnu : ${name}.`);
    const model = DEFAULTS[field];
    if (Array.isArray(model) ? !Array.isArray(value) || value.some((v) => typeof v !== 'string') : typeof value !== typeof model)
      throw new SettingsError(name, 'Valeur invalide.');
    const list = (Array.isArray(value) ? value : [value]) as unknown[];
    const limit = LIMITS[field];
    if (limit && [...String(value)].length > limit) throw new SettingsError(name, `${limit} caractères maximum.`);
    const choices = CHOICES[field];
    if (choices && list.some((v) => !choices.includes(String(v)))) throw new SettingsError(name, 'Choix invalide.');
    if (IDS.includes(field) && list.some((v) => !/^\d{17,20}$/.test(String(v)))) throw new SettingsError(name, 'Identifiant Discord invalide.');
    if ((field === 'reviewChannel' || field === 'logChannel') && value !== '' && !/^\d{17,20}$/.test(String(value)))
      throw new SettingsError(name, 'Salon invalide.');
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)) throw new SettingsError(name, 'Durée invalide.');
    if ((field === 'color' || field === 'replyColor' || field === 'palette') && list.some((v) => v !== '' && !/^#[0-9a-f]{6}$/i.test(String(v)))) throw new SettingsError(name, 'Couleur attendue : #RRGGBB.');
    if (field === 'palette' && list.length > 12) throw new SettingsError(name, '12 couleurs maximum.');
    if (field === 'bannerUrl' && value !== '' && (!URL.canParse(String(value)) || new URL(String(value)).protocol !== 'https:')) throw new SettingsError(name, 'Adresse attendue : https://…');
    if ((field === 'confessAliases' || field === 'replyAliases') && list.some((v) => !/^[-_\p{Ll}\p{Lo}\p{N}]{1,32}$/u.test(String(v))))
      throw new SettingsError(name, 'Alias : 32 caractères maximum, minuscules, chiffres et tirets.');
  }
}

function read(db: DatabaseSync, guildId: string, channelId: string): Partial<GuildSettings> {
  const row = db.prepare('SELECT json FROM settings WHERE guild_id = ? AND channel_id = ?').get(guildId, channelId);
  return row ? (JSON.parse(String(row.json)) as Partial<GuildSettings>) : {};
}

export function getSettings(db: DatabaseSync, guildId: string, channelId = ''): GuildSettings {
  const guild: GuildSettings = { ...structuredClone(DEFAULTS), ...read(db, guildId, '') };
  return channelId && guild.advanced ? { ...guild, ...read(db, guildId, channelId) } : guild;
}

export function saveSettings(db: DatabaseSync, guildId: string, patch: Partial<GuildSettings>, actorId: string, channelId = ''): GuildSettings {
  validate(patch);
  if (channelId) {
    const refused = Object.keys(patch).find((f) => GUILD_ONLY.includes(f as keyof GuildSettings));
    if (refused) throw new SettingsError(refused, 'Ce réglage vaut pour tout le serveur.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const before = read(db, guildId, channelId);
    const next = { ...before, ...patch };
    const changed = Object.keys(patch).filter((f) => JSON.stringify(before[f as keyof GuildSettings]) !== JSON.stringify(patch[f as keyof GuildSettings]));
    db.prepare('INSERT INTO settings VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET json = excluded.json').run(guildId, channelId, JSON.stringify(next));
    // L'historique garde le nom des réglages, jamais leur valeur.
    if (changed.length)
      db.prepare('INSERT INTO settings_history (guild_id, channel_id, actor_id, fields, at) VALUES (?, ?, ?, ?, ?)').run(guildId, channelId, actorId, changed.join(','), Date.now());
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return getSettings(db, guildId, channelId);
}
