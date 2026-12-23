import type { GuildSettings } from '../core/settings.ts';

type Kind = 'flag' | 'text' | 'lines' | 'many' | 'duration' | 'number';
export const SPACES = ['publier', 'proteger', 'personnaliser', 'journal'] as const;
export type Space = (typeof SPACES)[number];
export const FIELDS: Record<Space, Partial<Record<keyof GuildSettings, Kind>>> = {
  publier: { locale: 'text', channels: 'many', advanced: 'flag', confessions: 'flag', polls: 'flag', attachments: 'flag', autoThread: 'flag', replyNotices: 'flag' },
  proteger: { reviewChannel: 'text', reviewAnonymous: 'flag', filterWords: 'lines', filterFragments: 'lines', filterPatterns: 'lines', filterAction: 'text', cooldownSeconds: 'duration', minAccountAgeSeconds: 'duration', burstLimit: 'number', allowedRoles: 'many', deniedRoles: 'many' },
  personnaliser: { confessionTitle: 'text', replyTitle: 'text', footer: 'text', color: 'text', confessLabel: 'text', pollLabel: 'text', replyLabel: 'text', confessStyle: 'text', pollStyle: 'text', replyStyle: 'text', replyOnReplies: 'flag', oldButtons: 'text', textStyle: 'text', palette: 'lines', replyColor: 'text', bannerUrl: 'text', showNumber: 'flag', showDate: 'flag', titleIcon: 'flag', buttonIcons: 'flag', panelTitle: 'text', panelText: 'text', confessAliases: 'lines', replyAliases: 'lines' },
  journal: { logChannel: 'text', logFields: 'many', logEvents: 'many', exemptUsers: 'lines', exemptRoles: 'many' },
};
export const GUILD_WIDE = new Set<string>(['locale', 'channels', 'advanced', 'confessAliases', 'replyAliases', 'exemptUsers', 'exemptRoles']);

export function readForm(space: Space, body: Record<string, unknown>, perChannel: boolean): Partial<GuildSettings> {
  const patch: Record<string, unknown> = {};
  const text = (v: unknown) => (typeof v === 'string' ? v.replaceAll('\r', '').trim() : '');
  for (const [name, kind] of Object.entries(FIELDS[space])) {
    if (perChannel && GUILD_WIDE.has(name)) continue;
    const value = body[name];
    if (kind === 'flag') patch[name] = value === 'on';
    else if (kind === 'number') patch[name] = Number(text(value) || 0);
    else if (kind === 'text') patch[name] = text(value);
    else if (kind === 'lines') patch[name] = [...new Set(text(value).split('\n').map((l) => l.trim()).filter(Boolean))];
    else if (kind === 'many') patch[name] = (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string' && v);
    else patch[name] = Math.round(Number(text(value) || 0) * Number(body[`${name}Unit`] ?? 60));
  }
  return patch as Partial<GuildSettings>;
}
export function splitDuration(seconds: number): { value: number | ''; unit: number } {
  const unit = [86400, 3600, 60].find((u) => seconds && seconds % u === 0) ?? 60;
  return { value: seconds ? seconds / unit : '', unit };
}
