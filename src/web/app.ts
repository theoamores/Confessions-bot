import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { addBlock, clearBlocks, listBlocks, removeBlock } from '../core/blocks.ts';
import type { Vault } from '../core/crypto.ts';
import { applyFilter, validateFilter } from '../core/filter.ts';
import type { SendLog } from '../core/log-sender.ts';
import { getSettings, LOG_EVENTS, LOG_FIELDS, saveSettings, SettingsError, type GuildSettings } from '../core/settings.ts';
import { EVERYWHERE, getState, PRESENCES, setState, type AppState } from '../core/state.ts';
import { t } from '../core/texts.ts';
import { maskWebhook, parseWebhookUrl } from '../core/webhook.ts';
import type { BotGuild, DiscordApi, ProfilePatch } from './discord-api.ts';
import { readForm, SPACES, splitDuration, type Space } from './fields.ts';

export interface WebDeps { db: DatabaseSync; vault: Vault; api: DiscordApi; sendLog: SendLog; baseUrl: string; clientId: string; developerIds?: string[] }
interface Session { userId: string; name: string; managed: Set<string>; csrf: string; expires: number; flash?: { ok: boolean; text: string } }
type Say = (fr: string, en: string) => string;
type Form = Record<string, string | undefined>;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DAY = 86_400_000;
const PRIVATE: (keyof GuildSettings)[] = ['logWebhookSealed', 'exemptUsers'];
const INVITE_PERMISSIONS = '326484741120';
const FIELD_NAMES: Record<string, [string, string]> = {
  filterPatterns: ['Expressions régulières', 'Regular expressions'], color: ['Couleur', 'Colour'], confessAliases: ['Autres noms de /confess', 'Other names for /confess'], replyAliases: ['Autres noms de /reply', 'Other names for /reply'],
  burstLimit: ['Limite anti-raid', 'Raid limit'], exemptUsers: ['Membres masqués dans le salon', 'Members hidden in the channel'], cooldownSeconds: ['Attente entre deux envois', 'Wait between messages'], minAccountAgeSeconds: ['Âge minimum du compte', 'Minimum account age'],
};
const token = () => randomBytes(32).toString('base64url');
const same = (a: unknown, b: string) => typeof a === 'string' && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookie = (req: Request, name: string) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const isId = (value: unknown): value is string => typeof value === 'string' && /^\d{17,20}$/.test(value);

export function createApp({ db, vault, api, sendLog, baseUrl, clientId, developerIds = [] }: WebDeps) {
  const app = express();
  const sessions = new Map<string, Session>();
  const options = { httpOnly: true, sameSite: 'lax', secure: baseUrl.startsWith('https:'), path: '/' } as const;
  const invite = `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=${INVITE_PERMISSIONS}`;
  app.set('view engine', 'ejs');
  app.set('views', `${ROOT}views`);
  app.disable('x-powered-by');
  app.use('/static', express.static(`${ROOT}public`));
  app.use((req, res, next) => {
    res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; font-src 'self'; img-src 'self' data: https://cdn.discordapp.com; form-action 'self' https://discord.com; base-uri 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store' });
    const english = req.acceptsLanguages('fr', 'en') === 'en';
    res.locals.lang = english ? 'en' : 'fr';
    res.locals.L = ((fr, en) => (english ? en : fr)) satisfies Say;
    next();
  });
  app.use('/g/:id/profile', express.urlencoded({ extended: false, limit: '22mb' }));
  app.use(express.urlencoded({ extended: false, limit: '300kb', parameterLimit: 2000 }));

  const L = (res: Response) => res.locals.L as Say;
  const need = (res: Response) => res.locals.session as Session;
  const flash = (res: Response, ok: boolean, text: string) => { need(res).flash = { ok, text }; };
  const stop = (res: Response, status: number, title: string, text: string) => void res.status(status).render('message', { title, text });
  function sessionOf(req: Request): Session | undefined {
    const id = cookie(req, 'murmure');
    const s = id ? sessions.get(id) : undefined;
    if (s && s.expires < Date.now()) { sessions.delete(id!); return undefined; }
    return s;
  }
  async function isDeveloper(userId: string): Promise<boolean> {
    return developerIds.includes(userId) || (await api.developers().catch(() => [] as string[])).includes(userId);
  }
  const takeFlash = (session: Session) => { const f = session.flash ?? null; delete session.flash; return f; };

  app.get('/', async (req, res) => {
    const session = sessionOf(req);
    if (!session) return void res.render('welcome');
    const dev = await isDeveloper(session.userId);
    const guilds = (await api.botGuilds()).filter((g) => dev || session.managed.has(g.id)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    res.render('servers', { session, dev, guilds, invite, flash: takeFlash(session) });
  });
  app.get('/login', (_req, res) => {
    const state = token();
    res.cookie('murmure_state', state, { ...options, maxAge: 600_000 });
    res.redirect(`https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'identify guilds', redirect_uri: `${baseUrl}/callback`, state })}`);
  });
  app.get('/callback', async (req, res) => {
    const state = cookie(req, 'murmure_state');
    res.clearCookie('murmure_state', options);
    if (!state || !same(req.query.state, state) || typeof req.query.code !== 'string') return stop(res, 400, L(res)('Connexion interrompue', 'Sign-in interrupted'), L(res)('Reviens à l’accueil et recommence la connexion.', 'Go back to the start and sign in again.'));
    const user = await api.login(req.query.code);
    for (const [key, s] of sessions) if (s.expires < Date.now()) sessions.delete(key);
    const id = token();
    sessions.set(id, { userId: user.id, name: user.name, managed: new Set(user.guilds.map((g) => g.id)), csrf: token(), expires: Date.now() + DAY });
    res.cookie('murmure', id, { ...options, maxAge: DAY });
    res.redirect('/');
  });

  app.use(async (req, res, next) => {
    const session = sessionOf(req);
    if (!session) return void res.redirect('/');
    res.locals.session = session;
    if (req.method !== 'GET' && !same((req.body as Form | undefined)?._csrf, session.csrf)) return stop(res, 403, L(res)('Page expirée', 'Page expired'), L(res)('Recharge la page, puis recommence.', 'Reload the page, then try again.'));
    res.locals.dev = await isDeveloper(session.userId);
    next();
  });
  app.post('/logout', (req, res) => { sessions.delete(cookie(req, 'murmure')!); res.clearCookie('murmure', options); res.redirect('/'); });

  // ---- Espace développeur ----
  const d = express.Router();
  d.use((_req, res, next) => (res.locals.dev ? next() : stop(res, 403, L(res)('Accès refusé', 'Access denied'), L(res)('Cette page est réservée au développeur du bot.', 'This page is for the bot’s developer only.'))));
  const openTickets = (guildId: string) => db.prepare("SELECT t.id, t.kind, t.body_sealed, t.created_at, e.number FROM tickets t LEFT JOIN entries e ON e.id = t.entry_id WHERE t.guild_id = ? AND t.status = 'open' ORDER BY t.id DESC LIMIT 100").all(guildId)
    .map((r) => ({ id: Number(r.id), kind: String(r.kind), number: r.number, ...(JSON.parse(vault.open(String(r.body_sealed))) as { text: string; reason: string }) }));
  function settleTicket(guildId: string, id: unknown, action: unknown): void {
    const ticket = db.prepare("SELECT * FROM tickets WHERE id = ? AND guild_id = ? AND status = 'open'").get(Number(id) || 0, guildId);
    if (!ticket) return;
    if (ticket.kind === 'appeal' && action === 'accept') removeBlock(db, guildId, { fingerprint: String(ticket.author_print) });
    db.prepare("UPDATE tickets SET status = 'closed', body_sealed = NULL WHERE id = ?").run(Number(ticket.id));
  }
  d.get('/', async (_req, res) => {
    const count = (sql: string) => new Map(db.prepare(sql).all().map((r) => [String(r.guild_id), Number(r.n)]));
    const published = count("SELECT guild_id, count(*) AS n FROM entries WHERE status = 'published' GROUP BY guild_id");
    const waiting = count("SELECT guild_id, count(*) AS n FROM tickets WHERE status = 'open' GROUP BY guild_id");
    const errors = count('SELECT guild_id, count(*) AS n FROM deliveries WHERE error IS NOT NULL GROUP BY guild_id');
    const guilds = (await api.botGuilds()).map((g) => ({ ...g, ready: getSettings(db, g.id).channels.length > 0, published: published.get(g.id) ?? 0, waiting: waiting.get(g.id) ?? 0, errors: errors.get(g.id) ?? 0 })).sort((a, b) => b.published - a.published || a.name.localeCompare(b.name, 'fr'));
    const state = getState(db);
    const alive = state.heartbeat !== null && Date.now() - state.heartbeat.at < 45_000;
    res.render('developer', { guilds, state, alive, PRESENCES, blocks: listBlocks(db, EVERYWHERE), tickets: openTickets(EVERYWHERE), flash: takeFlash(need(res)) });
  });
  d.post('/state', (req, res) => {
    const body = req.body as Form;
    const presence = PRESENCES.find((p) => p === body.presence) ?? 'online';
    setState(db, { paused: body.paused === 'on', activity: String(body.activity ?? '').trim().slice(0, 128), presence } satisfies Partial<AppState>);
    flash(res, true, L(res)('Enregistré. Le bot l’applique dans les 15 secondes.', 'Saved. The bot applies it within 15 seconds.'));
    res.redirect(303, '/dev');
  });
  d.post('/commands', (_req, res) => {
    setState(db, { resync: Date.now() });
    flash(res, true, L(res)('Commandes renvoyées à Discord dans les 15 secondes. Recharge ensuite Discord avec Ctrl+R.', 'Commands will be sent to Discord within 15 seconds. Then reload Discord with Ctrl+R.'));
    res.redirect(303, '/dev');
  });
  d.post('/block', (req, res) => {
    const { user, reason, remove } = req.body as Form;
    if (remove) { removeBlock(db, EVERYWHERE, { id: Number(remove) || 0 }); flash(res, true, L(res)('Blocage général levé.', 'Global block lifted.')); }
    else if (!isId(user)) flash(res, false, L(res)('Colle l’identifiant Discord du membre : 17 à 20 chiffres.', 'Paste the member’s Discord ID: 17 to 20 digits.'));
    else {
      addBlock(db, EVERYWHERE, { fingerprint: vault.fingerprint(EVERYWHERE, user), userId: user, ...(reason?.trim() && { reason: reason.trim().slice(0, 300) }) });
      flash(res, true, L(res)('Membre bloqué sur tous les serveurs.', 'Member blocked on every server.'));
    }
    res.redirect(303, '/dev');
  });
  d.post('/tickets/:ticket', (req, res) => { settleTicket(EVERYWHERE, req.params.ticket, (req.body as Form).action); res.redirect(303, '/dev'); });
  d.post('/leave', async (req, res) => {
    const { guild, confirm } = req.body as Form;
    const target = (await api.botGuilds()).find((g) => g.id === guild);
    if (!target || confirm?.trim() !== target.name.trim()) flash(res, false, L(res)('Le nom saisi ne correspond pas : Murmure reste sur ce serveur.', 'The name does not match: Murmure stays on that server.'));
    else { await api.leave(target.id); flash(res, true, L(res)(`Murmure a quitté ${target.name}. Ses réglages sont conservés.`, `Murmure left ${target.name}. Its settings are kept.`)); }
    res.redirect(303, '/dev');
  });
  app.use('/dev', d);

  // ---- Réglages d'un serveur ----
  const g = express.Router({ mergeParams: true });
  const gid = (req: Request) => String(req.params.id);
  g.use(async (req, res, next) => {
    const card: BotGuild | undefined = isId(gid(req)) ? (await api.botGuilds()).find((x) => x.id === gid(req)) : undefined;
    // Le développeur passe partout où le bot est présent ; les autres sont revérifiés auprès de Discord.
    if (!card || !(res.locals.dev || (await api.canManage(card.id, need(res).userId)))) return stop(res, 403, L(res)('Accès refusé', 'Access denied'), L(res)('Il faut la permission « Gérer le serveur », et Murmure doit être présent sur ce serveur.', 'You need the “Manage Server” permission, and Murmure must be on that server.'));
    const { locale } = getSettings(db, card.id);
    res.locals.card = card;
    res.locals.lang = locale;
    res.locals.L = ((fr, en) => (locale === 'en' ? en : fr)) satisfies Say;
    next();
  });
  const back = (req: Request, res: Response, space: string, channel = '') => res.redirect(303, `/g/${gid(req)}/${space}${channel ? `?salon=${channel}` : ''}`);
  function fail(res: Response, error: unknown): void {
    if (!(error instanceof SettingsError)) throw error;
    const name = FIELD_NAMES[error.field];
    flash(res, false, `${name ? L(res)(...name) : error.field} : ${L(res)(error.message, 'this value is not accepted.')}`);
  }
  const changed = (req: Request, res: Response, detail: string) => void sendLog(gid(req), { name: 'settings', moderatorId: need(res).userId, detail }, getSettings(db, gid(req))).catch(() => {});
  function checkPatterns(patch: Partial<GuildSettings>): void {
    const bad = validateFilter(patch.filterPatterns ?? [])[0];
    if (bad) throw new SettingsError('filterPatterns', `ligne ${bad.line}, ${bad.message}`);
  }
  async function shared(req: Request, res: Response) {
    const s = getSettings(db, gid(req));
    return { flash: takeFlash(need(res)), guildId: gid(req), guild: await api.guild(gid(req)), s, channel: '', label: (k: string) => t(s.locale, k as Parameters<typeof t>[1]) };
  }

  g.get('/', (req, res) => back(req, res, 'publier'));
  g.get('/export', (req, res) => {
    const data = Object.fromEntries(Object.entries(getSettings(db, gid(req))).filter(([k]) => !PRIVATE.includes(k as keyof GuildSettings)));
    res.attachment(`murmure-${gid(req)}.json`).json(data);
  });
  g.get('/assistant', async (req, res) => res.render('assistant', { ...(await shared(req, res)), space: 'assistant' }));
  g.get('/:space', async (req, res, next) => {
    const space = req.params.space as Space;
    if (!SPACES.includes(space)) return next();
    const id = gid(req);
    const base = await shared(req, res);
    const channel = base.s.advanced && base.s.channels.includes(String(req.query.salon)) ? String(req.query.salon) : '';
    const s = getSettings(db, id, channel);
    const webhook = s.logWebhookSealed ? parseWebhookUrl(vault.open(s.logWebhookSealed)) : null;
    // undefined : Discord n'a pas répondu, on n'affirme rien.
    const hook = webhook && space === 'journal' ? await api.webhook(webhook.id, webhook.token).catch(() => undefined) : undefined;
    res.render(space, {
      hook, elsewhere: hook ? hook.guildId !== id : false, selfExempt: s.exemptUsers.includes(need(res).userId),
      ...base, s, space, channel, tickets: space === 'journal' ? openTickets(id) : [], webhook: webhook && maskWebhook(webhook), blocks: listBlocks(db, id), splitDuration, LOG_FIELDS, LOG_EVENTS,
      deliveries: db.prepare('SELECT target, error, at FROM deliveries WHERE guild_id = ?').all(id),
      history: db.prepare('SELECT actor_id, fields, at FROM settings_history WHERE guild_id = ? ORDER BY id DESC LIMIT 20').all(id),
      stats: db.prepare("SELECT kind, count(*) AS total, sum(created_at > ?) AS week FROM entries WHERE guild_id = ? AND status = 'published' GROUP BY kind").all(Date.now() - 7 * DAY, id),
    });
  });

  g.post('/settings/:space', (req, res) => {
    const space = req.params.space as Space;
    if (!SPACES.includes(space)) return void res.sendStatus(404);
    const body = req.body as Record<string, unknown>;
    const current = getSettings(db, gid(req));
    const channel = current.advanced && current.channels.includes(String(body.salon)) ? String(body.salon) : '';
    try {
      const patch = readForm(space, body, Boolean(channel));
      checkPatterns(patch);
      saveSettings(db, gid(req), patch, need(res).userId, channel);
      flash(res, true, L(res)('Réglages enregistrés.', 'Settings saved.'));
      changed(req, res, `Dashboard, ${space}`);
    } catch (error) { fail(res, error); }
    back(req, res, space, channel);
  });
  g.post('/reset-channel', (req, res) => {
    const { salon, space } = req.body as Form;
    if (isId(salon)) db.prepare('DELETE FROM settings WHERE guild_id = ? AND channel_id = ?').run(gid(req), salon);
    flash(res, true, L(res)('Ce salon suit à nouveau les réglages du serveur.', 'This channel follows the server settings again.'));
    back(req, res, SPACES.includes(space as Space) ? space! : 'publier', isId(salon) ? salon : '');
  });
  g.post('/webhook', (req, res) => {
    const { url, action } = req.body as Form;
    const ref = action === 'remove' ? null : parseWebhookUrl(url ?? '');
    if (action !== 'remove' && !ref) flash(res, false, L(res)('Colle une adresse qui commence par https://discord.com/api/webhooks/.', 'Paste an address starting with https://discord.com/api/webhooks/.'));
    else {
      saveSettings(db, gid(req), { logWebhookSealed: ref ? vault.seal(`https://discord.com/api/webhooks/${ref.id}/${ref.token}`) : '' }, need(res).userId);
      if (!ref) db.prepare("DELETE FROM deliveries WHERE guild_id = ? AND target = 'webhook'").run(gid(req));
      flash(res, true, ref ? L(res)('Webhook enregistré.', 'Webhook saved.') : L(res)('Webhook retiré.', 'Webhook removed.'));
    }
    back(req, res, 'journal');
  });
  g.post('/test-log', async (req, res) => {
    const results = await sendLog(gid(req), { name: 'settings', moderatorId: need(res).userId, detail: 'Test' }, getSettings(db, gid(req)), true);
    const bad = results.filter((r) => r.error);
    const where = (target: string) => (target === 'webhook' ? 'Webhook' : L(res)('Salon', 'Channel'));
    flash(res, results.length > 0 && !bad.length, !results.length ? L(res)('Enregistre d’abord un salon ou un webhook.', 'Save a channel or a webhook first.') : bad.length ? bad.map((r) => `${where(r.target)} : ${r.error}`).join(' ') : L(res)('Test envoyé.', 'Test sent.'));
    back(req, res, 'journal');
  });
  g.post('/filter-test', (req, res) => {
    const result = applyFilter(((req.body as Form).sample ?? '').slice(0, 2000), getSettings(db, gid(req)));
    const verdict = { pass: L(res)('Ce texte serait publié.', 'This text would be published.'), reject: L(res)('Ce texte serait refusé.', 'This text would be refused.'), review: L(res)('Ce texte irait en relecture.', 'This text would go to review.'), mask: L(res)('Ce texte deviendrait : ', 'This text would become: ') + result.text };
    flash(res, true, verdict[result.action]);
    back(req, res, 'proteger');
  });
  g.post('/blocks', (req, res) => {
    const id = (req.body as Form).block;
    if (id === 'all') clearBlocks(db, gid(req)); else removeBlock(db, gid(req), { id: Number(id) || 0 });
    flash(res, true, L(res)('Blocage levé.', 'Block lifted.'));
    changed(req, res, 'Dashboard, blocages');
    back(req, res, 'proteger');
  });
  g.post('/tickets/:ticket', (req, res) => { settleTicket(gid(req), req.params.ticket, (req.body as Form).action); back(req, res, 'journal'); });
  g.post('/profile', async (req, res) => {
    const body = req.body as Form;
    const patch: ProfilePatch = { nick: (body.nick ?? '').trim().slice(0, 32) || null, bio: (body.bio ?? '').trim().slice(0, 190) || null };
    for (const key of ['avatar', 'banner'] as const) {
      if (body[`${key}Clear`] === 'on') patch[key] = null;
      else if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(body[key] ?? '')) patch[key] = body[key]!;
    }
    try { await api.updateProfile(gid(req), patch); flash(res, true, L(res)('Profil appliqué sur ce serveur.', 'Profile applied on this server.')); }
    catch { flash(res, false, L(res)('Discord a refusé ce profil. Vérifie les images et la permission de changer de pseudo.', 'Discord refused this profile. Check the images and the nickname permission.')); }
    back(req, res, 'personnaliser');
  });
  g.post('/import', (req, res) => {
    try {
      const raw = JSON.parse((req.body as Form).json ?? '') as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError();
      const patch = Object.fromEntries(Object.entries(raw).filter(([k]) => !PRIVATE.includes(k as keyof GuildSettings))) as Partial<GuildSettings>;
      if (Array.isArray(patch.filterPatterns)) checkPatterns(patch);
      saveSettings(db, gid(req), patch, need(res).userId);
      flash(res, true, L(res)('Réglages importés.', 'Settings imported.'));
      changed(req, res, 'Dashboard, import');
    } catch (error) {
      if (error instanceof SyntaxError) flash(res, false, L(res)('Ce texte n’est pas un export Murmure.', 'This text is not a Murmure export.')); else fail(res, error);
    }
    back(req, res, 'journal');
  });
  g.post('/assistant', (req, res) => {
    const body = req.body as Record<string, unknown>;
    if (body.confirm !== 'on') { flash(res, false, L(res)('Coche la confirmation pour appliquer.', 'Tick the confirmation to apply.')); return back(req, res, 'assistant'); }
    try {
      const list = (Array.isArray(body.channels) ? body.channels : [body.channels]).filter((c) => typeof c === 'string');
      saveSettings(db, gid(req), { channels: list, reviewChannel: String(body.reviewChannel ?? ''), reviewAnonymous: body.reviewAnonymous === 'on', logChannel: String(body.logChannel ?? '') }, need(res).userId);
      flash(res, true, L(res)('C’est réglé. Murmure est prêt.', 'All set. Murmure is ready.'));
      changed(req, res, 'Dashboard, assistant');
    } catch (error) { fail(res, error); }
    back(req, res, 'publier');
  });
  app.use('/g/:id', g);
  app.use((_req, res) => stop(res, 404, L(res)('Page introuvable', 'Page not found'), L(res)('Cette adresse ne mène à rien.', 'This address leads nowhere.')));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status;
    console.error('Dashboard', { type: (error as Error).name, status });
    if (status === 413) return stop(res, 413, L(res)('Fichier trop lourd', 'File too large'), L(res)('Choisis une image de moins de 7 Mo.', 'Choose an image under 7 MB.'));
    stop(res, 502, L(res)('Discord ne répond pas', 'Discord is not responding'), L(res)('Attends quelques secondes, puis recharge la page.', 'Wait a few seconds, then reload the page.'));
  });
  return app;
}
