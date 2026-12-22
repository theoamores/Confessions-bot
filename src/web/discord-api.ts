export interface GuildCard { id: string; name: string; icon: string | null }
export interface GuildInfo { name: string; channels: { id: string; name: string }[]; roles: { id: string; name: string }[] }
export interface ProfilePatch { nick?: string | null; bio?: string | null; avatar?: string | null; banner?: string | null }
export interface DiscordApi {
  login(code: string): Promise<{ id: string; name: string; guilds: GuildCard[] }>;
  /** Vérifié avec le jeton du bot, donc à jour même si la session est ancienne. */
  canManage(guildId: string, userId: string): Promise<boolean>;
  guild(guildId: string): Promise<GuildInfo>;
  updateProfile(guildId: string, patch: ProfilePatch): Promise<void>;
}
const API = 'https://discord.com/api/v10';
const MANAGE = 0x20n | 0x8n;

export function createDiscordApi(c: { token: string; clientId: string; clientSecret: string; redirectUri: string }): DiscordApi {
  async function call<T>(path: string, init: RequestInit = {}, authorization = `Bot ${c.token}`): Promise<T> {
    const res = await fetch(API + path, { ...init, signal: AbortSignal.timeout(10_000), headers: { ...(authorization && { authorization }), ...init.headers } });
    if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error('discord'), { status: res.status }); }
    return (await res.json()) as T;
  }
  type Role = { id: string; name: string; permissions: string; position: number; managed: boolean };
  return {
    async login(code) {
      const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: c.redirectUri, client_id: c.clientId, client_secret: c.clientSecret });
      const grant = await call<{ access_token: string }>('/oauth2/token', { method: 'POST', body }, '');
      const bearer = `Bearer ${grant.access_token}`;
      const [user, guilds] = await Promise.all([
        call<{ id: string; username: string; global_name: string | null }>('/users/@me', {}, bearer),
        call<(GuildCard & { permissions: string; owner: boolean })[]>('/users/@me/guilds', {}, bearer),
      ]);
      return { id: user.id, name: user.global_name ?? user.username, guilds: guilds.filter((g) => g.owner || BigInt(g.permissions) & MANAGE).map(({ id, name, icon }) => ({ id, name, icon })) };
    },
    async canManage(guildId, userId) {
      try {
        const [guild, member] = await Promise.all([call<{ owner_id: string; roles: Role[] }>(`/guilds/${guildId}`), call<{ roles: string[] }>(`/guilds/${guildId}/members/${userId}`)]);
        return guild.owner_id === userId || guild.roles.some((r) => (r.id === guildId || member.roles.includes(r.id)) && BigInt(r.permissions) & MANAGE);
      } catch (error) {
        if ([403, 404].includes((error as { status: number }).status)) return false;
        throw error;
      }
    },
    async guild(guildId) {
      const [guild, channels] = await Promise.all([call<{ name: string; roles: Role[] }>(`/guilds/${guildId}`), call<{ id: string; name: string; type: number; position: number }[]>(`/guilds/${guildId}/channels`)]);
      return {
        name: guild.name,
        channels: channels.filter((x) => x.type === 0 || x.type === 5).sort((a, b) => a.position - b.position).map(({ id, name }) => ({ id, name })),
        roles: guild.roles.filter((r) => r.id !== guildId && !r.managed).sort((a, b) => b.position - a.position).map(({ id, name }) => ({ id, name })),
      };
    },
    async updateProfile(guildId, patch) {
      await call(`/guilds/${guildId}/members/@me`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) });
    },
  };
}
