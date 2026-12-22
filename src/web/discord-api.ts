export interface GuildCard { id: string; name: string; icon: string | null }
export interface BotGuild extends GuildCard { members: number }
export interface GuildInfo { name: string; channels: { id: string; name: string }[]; roles: { id: string; name: string }[] }
export interface ProfilePatch { nick?: string | null; bio?: string | null; avatar?: string | null; banner?: string | null }
export interface DiscordApi {
  login(code: string): Promise<{ id: string; name: string; guilds: GuildCard[] }>;
  /** Vérifié avec le jeton du bot, donc à jour même si la session est ancienne. */
  canManage(guildId: string, userId: string): Promise<boolean>;
  guild(guildId: string): Promise<GuildInfo>;
  updateProfile(guildId: string, patch: ProfilePatch): Promise<void>;
  /** Serveurs où le bot est présent. */
  botGuilds(): Promise<BotGuild[]>;
  /** Propriétaire de l'application Discord, ou membres de son équipe. */
  developers(): Promise<string[]>;
  leave(guildId: string): Promise<void>;
  /** Nom et serveur d'un webhook ; null s'il n'existe plus. */
  webhook(id: string, token: string): Promise<{ name: string; guildId: string | null } | null>;
}
const API = 'https://discord.com/api/v10';
const MANAGE = 0x20n | 0x8n;

export function createDiscordApi(c: { token: string; clientId: string; clientSecret: string; redirectUri: string }): DiscordApi {
  async function call<T>(path: string, init: RequestInit = {}, authorization = `Bot ${c.token}`): Promise<T> {
    const res = await fetch(API + path, { ...init, signal: AbortSignal.timeout(10_000), headers: { ...(authorization && { authorization }), ...init.headers } });
    if (!res.ok) { await res.body?.cancel(); throw Object.assign(new Error('discord'), { status: res.status }); }
    return (res.status === 204 ? undefined : await res.json()) as T;
  }
  /** Garde une réponse quelques instants ; une erreur n'est jamais gardée. */
  function remember<T>(ms: number, load: () => Promise<T>) {
    let kept: { at: number; value: Promise<T> } | null = null;
    return {
      get(): Promise<T> {
        if (!kept || Date.now() - kept.at > ms) {
          const mine = { at: Date.now(), value: load() };
          kept = mine;
          mine.value.catch(() => { if (kept === mine) kept = null; });
        }
        return kept.value;
      },
      forget: () => { kept = null; },
    };
  }
  const guildList = remember(20_000, async () => {
    const all: BotGuild[] = [];
    for (let after = '0'; ;) {
      const page = await call<(GuildCard & { approximate_member_count?: number })[]>(`/users/@me/guilds?with_counts=true&limit=200&after=${after}`);
      all.push(...page.map((g) => ({ id: g.id, name: g.name, icon: g.icon, members: g.approximate_member_count ?? 0 })));
      if (page.length < 200) return all;
      after = page.at(-1)!.id;
    }
  });
  const owners = remember(300_000, async () => {
    const app = await call<{ owner?: { id: string }; team?: { members: { membership_state: number; role?: string; user: { id: string } }[] } | null }>('/applications/@me');
    if (app.team) return app.team.members.filter((m) => m.membership_state === 2 && m.role !== 'read_only').map((m) => m.user.id);
    return app.owner ? [app.owner.id] : [];
  });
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
    botGuilds: () => guildList.get(),
    developers: () => owners.get(),
    async webhook(id, token) {
      try {
        const hook = await call<{ name: string | null; guild_id?: string }>(`/webhooks/${id}/${token}`, {}, '');
        return { name: hook.name ?? 'Webhook', guildId: hook.guild_id ?? null };
      } catch (error) {
        if ((error as { status?: number }).status === 404) return null;
        throw error;
      }
    },
    async leave(guildId) { await call(`/users/@me/guilds/${guildId}`, { method: 'DELETE' }); guildList.forget(); },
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
