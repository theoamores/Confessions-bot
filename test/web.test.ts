import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { createLogSender } from '../src/core/log-sender.ts';
import { isBlocked } from '../src/core/blocks.ts';
import { EVERYWHERE, getState } from '../src/core/state.ts';
import { getSettings, saveSettings } from '../src/core/settings.ts';
import { createApp } from '../src/web/app.ts';

const G = '100000000000000001', C = '200000000000000001', R = '400000000000000001', U = '300000000000000001';
const db = openDatabase(':memory:');
const vault = createVault(randomBytes(32));
let allowed = true;
let developers: string[] = [];
const left: string[] = [];
const G2 = '100000000000000002', G3 = '100000000000000003';
const posts: string[] = [];
const app = createApp({
  db, vault, baseUrl: 'http://test', clientId: '1',
  api: {
    login: async () => ({ id: U, name: 'Test', guilds: [{ id: G, name: '<b>Serveur</b>', icon: null }, { id: G3, name: 'SansMurmure', icon: null }] }),
    canManage: async (id) => allowed && id === G,
    guild: async () => ({ name: '<script>x</script>', channels: [{ id: C, name: 'secrets' }], roles: [{ id: R, name: 'Équipe' }] }),
    updateProfile: async () => {},
    botGuilds: async () => [{ id: G, name: '<b>Serveur</b>', icon: null, members: 5 }, { id: G2, name: 'Ailleurs', icon: null, members: 9 }],
    developers: async () => developers,
    webhook: async () => ({ name: 'Relais', guildId: G2 }),
    leave: async (id) => { left.push(id); },
  },
  sendLog: createLogSender({ db, vault, token: 'x', fetch: async (url) => { posts.push(String(url)); return new Response('{}'); } }),
});
const server = app.listen(0);
after(() => server.close());
const url = () => `http://localhost:${(server.address() as AddressInfo).port}`;
let jar = '', csrf = '';
const get = (path: string) => fetch(url() + path, { redirect: 'manual', headers: { cookie: jar } });
const post = (path: string, data: Record<string, string> | [string, string][]) => fetch(url() + path, { method: 'POST', redirect: 'manual', headers: { cookie: jar }, body: new URLSearchParams(data) });
const grab = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))!;

test('non connecté : renvoyé à l’accueil', async () => {
  const r = await get(`/g/${G}/publier`);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
});
test('OAuth : état vérifié, cookie HttpOnly', async () => {
  const state = grab(await get('/login'), 'murmure_state').split(';')[0]!;
  jar = state;
  assert.equal((await get('/callback?code=a&state=faux')).status, 400);
  const cookie = grab(await get(`/callback?code=a&state=${state.split('=')[1]}`), 'murmure');
  assert.match(cookie, /HttpOnly/i);
  jar = cookie.split(';')[0]!;
});
test('toutes les pages s’affichent, HTML échappé', async () => {
  for (const p of ['publier', 'proteger', 'personnaliser', 'journal', 'assistant']) {
    const r = await get(`/g/${G}/${p}`);
    const html = await r.text();
    assert.equal(r.status, 200, p + html.slice(0, 300));
    assert.ok(!html.includes('<script>x'), p);
    csrf = /name="_csrf" value="([^"]+)"/.exec(html)![1]!;
  }
  assert.ok(!(await (await get('/')).text()).includes('<b>Serveur'));
});
test('CSRF et permission vérifiés à chaque enregistrement', async () => {
  assert.equal((await post(`/g/${G}/settings/publier`, { channels: C })).status, 403);
  allowed = false;
  assert.equal((await post(`/g/${G}/settings/publier`, { _csrf: csrf, channels: C })).status, 403);
  allowed = true;
  assert.deepEqual(getSettings(db, G).channels, []);
  assert.equal((await post(`/g/${G}/settings/publier`, { _csrf: csrf, channels: C, locale: 'fr', confessions: 'on', advanced: 'on' })).status, 303);
  assert.deepEqual(getSettings(db, G).channels, [C]);
  assert.equal(getSettings(db, G).polls, false);
});
test('réglage par salon, exemptions et regex refusée', async () => {
  await post(`/g/${G}/settings/proteger`, { _csrf: csrf, salon: C, filterAction: 'mask', cooldownSeconds: '2', cooldownSecondsUnit: '3600' });
  assert.equal(getSettings(db, G, C).cooldownSeconds, 7200);
  assert.equal(getSettings(db, G).cooldownSeconds, 0);
  await post(`/g/${G}/settings/journal`, { _csrf: csrf, logChannel: C, logFields: 'mention', logEvents: 'confession', exemptRoles: R, exemptUsers: U });
  assert.deepEqual([getSettings(db, G).exemptRoles, getSettings(db, G).exemptUsers, getSettings(db, G).logFields], [[R], [U], ['mention']]);
  await post(`/g/${G}/settings/proteger`, { _csrf: csrf, filterAction: 'reject', filterPatterns: 'ok\n(' });
  assert.match(await (await get(`/g/${G}/proteger`)).text(), /ligne 2/);
  assert.deepEqual(getSettings(db, G).filterPatterns, []);
});
test('webhook masqué, utilisé en plus du salon, absent de l’export', async () => {
  const secret = 'S'.repeat(68);
  await post(`/g/${G}/webhook`, { _csrf: csrf, url: `https://exemple.fr/api/webhooks/123456789012345678/${secret}` });
  assert.equal(getSettings(db, G).logWebhookSealed, '');
  await post(`/g/${G}/webhook`, { _csrf: csrf, url: `https://discord.com/api/webhooks/123456789012345678/${secret}` });
  assert.ok(!getSettings(db, G).logWebhookSealed.includes(secret));
  assert.ok(!(await (await get(`/g/${G}/journal`)).text()).includes(secret));
  posts.length = 0;
  await post(`/g/${G}/test-log`, { _csrf: csrf });
  assert.equal(posts.length, 2);
  assert.ok(posts.some((p) => p.includes('/webhooks/') && p.endsWith('?wait=true')));
  const page = await (await get(`/g/${G}/journal`)).text();
  assert.match(page, /Relais.*autre serveur/s);
  assert.match(page, /Ton compte est dans cette liste/);
  const data = await (await get(`/g/${G}/export`)).text();
  assert.ok(!data.includes('logWebhookSealed') && !data.includes(U));
  await post(`/g/${G}/import`, { _csrf: csrf, json: JSON.stringify({ footer: 'importé', logWebhookSealed: 'pirate' }) });
  assert.equal(getSettings(db, G).footer, 'importé');
  assert.notEqual(getSettings(db, G).logWebhookSealed, 'pirate');
});
test('assistant : rien ne change sans confirmation', async () => {
  saveSettings(db, G, { reviewChannel: C }, U);
  await post(`/g/${G}/assistant`, { _csrf: csrf, channels: C });
  assert.equal(getSettings(db, G).reviewChannel, C);
  await post(`/g/${G}/assistant`, { _csrf: csrf, channels: C, confirm: 'on' });
  assert.equal(getSettings(db, G).reviewChannel, '');
});
test('liste : seulement les serveurs gérés où le bot est présent', async () => {
  const html = await (await get('/')).text();
  assert.ok(html.includes(G));
  assert.ok(!html.includes('Ailleurs') && !html.includes('SansMurmure') && !html.includes('href="/dev"'));
  assert.equal((await get(`/g/${G2}/publier`)).status, 403);
  assert.equal((await get('/dev')).status, 403);
  assert.equal((await post('/dev/state', { _csrf: csrf, paused: 'on' })).status, 403);
  assert.equal(getState(db).paused, false);
});
test('le développeur règle tous les serveurs du bot, et seulement ceux-là', async () => {
  developers = [U];
  allowed = false;
  assert.ok((await (await get('/')).text()).includes('Ailleurs'));
  const page = await get('/dev');
  assert.equal(page.status, 200, await page.clone().text());
  assert.equal((await post(`/g/${G2}/settings/publier`, { _csrf: csrf, channels: C, locale: 'en', polls: 'on' })).status, 303);
  assert.deepEqual(getSettings(db, G2).channels, [C]);
  assert.match(await (await get(`/g/${G2}/publier`)).text(), /Open channels/);
  assert.equal((await get(`/g/${G3}/publier`)).status, 403);
});
test('pause, blocage général et départ confirmé par le nom', async () => {
  await post('/dev/state', { _csrf: csrf, paused: 'on', activity: 'chut', presence: 'dnd' });
  assert.deepEqual([getState(db).paused, getState(db).activity, getState(db).presence], [true, 'chut', 'dnd']);
  await post('/dev/block', { _csrf: csrf, user: '500000000000000001' });
  assert.ok(isBlocked(db, EVERYWHERE, vault.fingerprint(EVERYWHERE, '500000000000000001')));
  await post('/dev/leave', { _csrf: csrf, guild: G2, confirm: 'ailleur' });
  assert.deepEqual(left, []);
  await post('/dev/leave', { _csrf: csrf, guild: G2, confirm: 'Ailleurs' });
  assert.deepEqual(left, [G2]);
});
