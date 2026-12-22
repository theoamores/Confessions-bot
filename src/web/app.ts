import express, { type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { clearBlocks, listBlocks, removeBlock } from '../core/blocks.ts';
import type { Vault } from '../core/crypto.ts';
import { applyFilter, validateFilter } from '../core/filter.ts';
import type { SendLog } from '../core/log-sender.ts';
import { getSettings, LOG_EVENTS, LOG_FIELDS, saveSettings, SettingsError, type GuildSettings } from '../core/settings.ts';
import { t } from '../core/texts.ts';
import { maskWebhook, parseWebhookUrl } from '../core/webhook.ts';
import type { DiscordApi, GuildCard, ProfilePatch } from './discord-api.ts';
import { readForm, SPACES, splitDuration, type Space } from './fields.ts';

export interface WebDeps { db: DatabaseSync; vault: Vault; api: DiscordApi; sendLog: SendLog; baseUrl: string; clientId: string }
interface Session { userId: string; name: string; guilds: GuildCard[]; csrf: string; expires: number; flash?: { ok: boolean; text: string } }
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DAY = 86_400_000;
const PRIVATE: (keyof GuildSettings)[] = ['logWebhookSealed', 'exemptUsers'];
const token = () => randomBytes(32).toString('base64url');
const same = (a: unknown, b: string) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const cookie = (req: Request, name: string) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

export function createApp({ db, vault, api, sendLog, baseUrl, clientId }: WebDeps) {
  const app = express();
  const sessions = new Map<string, Session>();
  const options = { httpOnly: true, sameSite: 'lax', secure: baseUrl.startsWith('https:'), path: '/' } as const;
  app.set('view engine', 'ejs');
  app.set('views', `${ROOT}views`);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data: https://cdn.discordapp.com; form-action 'self' https://discord.com; base-uri 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store' });
    next();
  });
  app.use('/static', express.static(`${ROOT}public`));
  app.use('/g/:id/profile', express.urlencoded({ extended: false, limit: '22mb' }));
  app.use(express.urlencoded({ extended: false, limit: '300kb', parameterLimit: 2000 }));

  const sessionOf = (req: Request) => {
    const id = cookie(req, 'murmure');
    const s = id ? sessions.get(id) : undefined;
    if (s && s.expires < Date.now()) { sessions.delete(id!); return undefined; }
    return s;
  };
  const need = (res: Response) => res.locals.session as Session;

  app.get('/', (req, res) => {
    const session = sessionOf(req);
    const invite = `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot+applications.commands&permissions=309304871936`;
    res.render('home', { session, invite, flash: null });
  });
  app.get('/login', (_req, res) => {
    const state = token();
    res.cookie('murmure_state', state, { ...options, maxAge: 600_000 });
    res.redirect(`https://discord.com/oauth2/authorize?${new URLSearchParams({ client_id: clientId, response_type: 'code', scope: 'identify guilds', redirect_uri: `${baseUrl}/callback`, state })}`);
  });
  app.get('/callback', async (req, res) => {
    const state = cookie(req, 'murmure_state');
    res.clearCookie('murmure_state', options);
    if (!state || !same(req.query.state, state) || typeof req.query.code !== 'string') return void res.status(400).render('message', { title: 'Connexion interrompue', text: 'Reprends depuis l’accueil.' });
    const user = await api.login(req.query.code);
    for (const [key, s] of sessions) if (s.expires < Date.now()) sessions.delete(key);
    const id = token();
    sessions.set(id, { userId: user.id, name: user.name, guilds: user.guilds, csrf: token(), expires: Date.now() + DAY });
    res.cookie('murmure', id, { ...options, maxAge: DAY });
    res.redirect('/');
  });

  app.use((req, res, next) => {
    const session = sessionOf(req);
    if (!session) return void res.redirect('/');
    res.locals.session = session;
    if (req.method !== 'GET' && !same((req.body as Record<string, unknown> | undefined)?._csrf, session.csrf)) return void res.status(403).render('message', { title: 'Page expirée', text: 'Recharge la page, puis réessaie.' });
    next();
  });
  app.post('/logout', (req, res) => { sessions.delete(cookie(req, 'murmure')!); res.clearCookie('murmure', options); res.redirect('/'); });

  const g = express.Router({ mergeParams: true });
  const gid = (req: Request) => String(req.params.id);
  g.use(async (req, res, next) => {
    if (!/^\d{17,20}$/.test(gid(req)) || !(await api.canManage(gid(req), need(res).userId))) return void res.status(403).render('message', { title: 'Accès refusé', text: 'Il faut la permission « Gérer le serveur », et Murmure doit être présent sur ce serveur.' });
    next();
  });
  const flash = (res: Response, ok: boolean, text: string) => { need(res).flash = { ok, text }; };
  const back = (req: Request, res: Response, space: string, channel = '') => res.redirect(303, `/g/${gid(req)}/${space}${channel ? `?salon=${channel}` : ''}`);
  const fail = (res: Response, error: unknown) => {
    if (!(error instanceof SettingsError)) throw error;
    flash(res, false, `${error.field} : ${error.message}`);
  };
  const changed = (req: Request, res: Response, detail: string) => void sendLog(gid(req), { name: 'settings', moderatorId: need(res).userId, detail }, getSettings(db, gid(req))).catch(() => {});
  function checkPatterns(patch: Partial<GuildSettings>) {
    const bad = validateFilter(patch.filterPatterns ?? [])[0];
    if (bad) throw new SettingsError('filterPatterns', `ligne ${bad.line}, ${bad.message}`);
  }

  g.get('/', (req, res) => back(req, res, 'publier'));
  g.get('/export', (req, res) => {
    const data = Object.fromEntries(Object.entries(getSettings(db, gid(req))).filter(([k]) => !PRIVATE.includes(k as keyof GuildSettings)));
    res.attachment(`murmure-${gid(req)}.json`).json(data);
  });
  g.get('/assistant', async (req, res) => res.render('assistant', { ...(await shared(req, res)), space: 'assistant' }));

  async function shared(req: Request, res: Response) {
    const session = need(res);
    const notice = session.flash ?? null;
    delete session.flash;
    const s = getSettings(db, gid(req));
    return { session, flash: notice, guildId: gid(req), guild: await api.guild(gid(req)), s, L: (fr: string, en: string) => (s.locale === 'en' ? en : fr), label: (k: string) => t(s.locale, k as Parameters<typeof t>[1]) };
  }
  g.get('/:space', async (req, res, next) => {
    const space = req.params.space as Space;
    if (!SPACES.includes(space)) return next();
    const id = gid(req);
    const base = await shared(req, res);
    const channel = base.s.advanced && base.s.channels.includes(String(req.query.salon)) ? String(req.query.salon) : '';
    const s = getSettings(db, id, channel);
    const webhook = s.logWebhookSealed ? parseWebhookUrl(vault.open(s.logWebhookSealed)) : null;
    const tickets = space !== 'journal' ? [] : db.prepare("SELECT t.id, t.kind, t.body_sealed, t.created_at, e.number FROM tickets t LEFT JOIN entries e ON e.id = t.entry_id WHERE t.guild_id = ? AND t.status = 'open' ORDER BY t.id DESC LIMIT 100").all(id)
      .map((r) => ({ id: r.id, kind: r.kind, number: r.number, at: Number(r.created_at), ...(JSON.parse(vault.open(String(r.body_sealed))) as { text: string; reason: string }) }));
    res.render(space, {
      ...base, s, space, channel, tickets, webhook: webhook && maskWebhook(webhook), blocks: listBlocks(db, id), splitDuration, LOG_FIELDS, LOG_EVENTS,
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
      flash(res, true, current.locale === 'en' ? 'Saved.' : 'Enregistré.');
      changed(req, res, `Dashboard · ${space}`);
    } catch (error) { fail(res, error); }
    back(req, res, space, channel);
  });
  g.post('/reset-channel', (req, res) => {
    const { salon, space } = req.body as Record<string, string>;
    db.prepare("DELETE FROM settings WHERE guild_id = ? AND channel_id = ? AND channel_id <> ''").run(gid(req), String(salon));
    flash(res, true, 'Ce salon suit à nouveau les réglages du serveur.');
    back(req, res, SPACES.includes(space as Space) ? space! : 'publier', String(salon).replace(/\D/g, ''));
  });
  g.post('/webhook', (req, res) => {
    const { url, action } = req.body as Record<string, string>;
    const ref = action === 'remove' ? null : parseWebhookUrl(String(url));
    if (action !== 'remove' && !ref) flash(res, false, 'Colle une adresse de webhook Discord (https://discord.com/api/webhooks/…).');
    else {
      saveSettings(db, gid(req), { logWebhookSealed: ref ? vault.seal(`https://discord.com/api/webhooks/${ref.id}/${ref.token}`) : '' }, need(res).userId);
      if (!ref) db.prepare("DELETE FROM deliveries WHERE guild_id = ? AND target = 'webhook'").run(gid(req));
      flash(res, true, ref ? 'Webhook enregistré.' : 'Webhook retiré.');
    }
    back(req, res, 'journal');
  });
  g.post('/test-log', async (req, res) => {
    const results = await sendLog(gid(req), { name: 'settings', moderatorId: need(res).userId, detail: 'Test' }, getSettings(db, gid(req)), true);
    const bad = results.filter((r) => r.error);
    flash(res, results.length > 0 && !bad.length, !results.length ? 'Choisis d’abord un salon ou un webhook.' : bad.length ? bad.map((r) => `${r.target} : ${r.error}`).join(' ') : 'Test envoyé.');
    back(req, res, 'journal');
  });
  g.post('/filter-test', (req, res) => {
    const s = getSettings(db, gid(req));
    const result = applyFilter(String((req.body as Record<string, string>).sample ?? '').slice(0, 2000), s);
    const words = { pass: 'accepté', reject: 'refusé', review: 'envoyé en relecture', mask: `masqué → ${result.text}` };
    flash(res, true, `Résultat : ${words[result.action]}`);
    back(req, res, 'proteger');
  });
  g.post('/blocks', (req, res) => {
    const id = String((req.body as Record<string, string>).block);
    if (id === 'all') clearBlocks(db, gid(req)); else removeBlock(db, gid(req), { id: Number(id) || 0 });
    changed(req, res, 'Dashboard · blocages');
    back(req, res, 'proteger');
  });
  g.post('/tickets/:ticket', (req, res) => {
    const ticket = db.prepare("SELECT * FROM tickets WHERE id = ? AND guild_id = ? AND status = 'open'").get(Number(req.params.ticket) || 0, gid(req));
    if (ticket) {
      if (ticket.kind === 'appeal' && (req.body as Record<string, string>).action === 'accept') removeBlock(db, gid(req), { fingerprint: String(ticket.author_print) });
      db.prepare("UPDATE tickets SET status = 'closed', body_sealed = NULL WHERE id = ?").run(Number(ticket.id));
    }
    back(req, res, 'journal');
  });
  g.post('/profile', async (req, res) => {
    const body = req.body as Record<string, string>;
    const patch: ProfilePatch = { nick: String(body.nick ?? '').trim().slice(0, 32) || null, bio: String(body.bio ?? '').trim().slice(0, 190) || null };
    for (const key of ['avatar', 'banner'] as const) {
      if (body[`${key}Clear`] === 'on') patch[key] = null;
      else if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(body[key] ?? '')) patch[key] = body[key]!;
    }
    try { await api.updateProfile(gid(req), patch); flash(res, true, 'Profil mis à jour sur ce serveur.'); }
    catch { flash(res, false, 'Discord a refusé ce profil. Vérifie les images et la permission de changer de pseudo.'); }
    back(req, res, 'personnaliser');
  });
  g.post('/import', (req, res) => {
    try {
      const raw = JSON.parse(String((req.body as Record<string, string>).json)) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyntaxError();
      const patch = Object.fromEntries(Object.entries(raw).filter(([k]) => !PRIVATE.includes(k as keyof GuildSettings))) as Partial<GuildSettings>;
      saveSettings(db, gid(req), {}, need(res).userId);
      checkPatterns(patch);
      saveSettings(db, gid(req), patch, need(res).userId);
      flash(res, true, 'Réglages importés.');
      changed(req, res, 'Dashboard · import');
    } catch (error) {
      if (error instanceof SyntaxError) flash(res, false, 'Ce fichier n’est pas un export Murmure.'); else fail(res, error);
    }
    back(req, res, 'journal');
  });
  g.post('/assistant', (req, res) => {
    const body = req.body as Record<string, unknown>;
    if (body.confirm !== 'on') { flash(res, false, 'Coche la confirmation pour appliquer.'); return back(req, res, 'assistant'); }
    try {
      const list = (Array.isArray(body.channels) ? body.channels : [body.channels]).filter((c) => typeof c === 'string');
      saveSettings(db, gid(req), { channels: list, reviewChannel: String(body.reviewChannel ?? ''), reviewAnonymous: body.reviewAnonymous === 'on', logChannel: String(body.logChannel ?? '') }, need(res).userId);
      flash(res, true, 'Murmure est prêt.');
      changed(req, res, 'Dashboard · assistant');
    } catch (error) { fail(res, error); }
    back(req, res, 'publier');
  });
  app.use('/g/:id', g);
  app.use((_req, res) => void res.status(404).render('message', { title: 'Page introuvable', text: 'Cette page n’existe pas.' }));
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (error as { status?: number }).status;
    console.error('Dashboard', { type: (error as Error).name, status });
    res.status(status === 413 ? 413 : 502).render('message', { title: 'Un problème est survenu', text: status === 413 ? 'Ce fichier est trop lourd.' : 'Discord ne répond pas comme prévu. Réessaie dans un instant.' });
  });
  return app;
}
