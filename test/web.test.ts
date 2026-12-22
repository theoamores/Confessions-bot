import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { createLogSender } from '../src/core/log-sender.ts';
import { getSettings, saveSettings } from '../src/core/settings.ts';
import { createApp } from '../src/web/app.ts';

const G = '100000000000000001', C = '200000000000000001', R = '400000000000000001', U = '300000000000000001';
const db = openDatabase(':memory:');
const vault = createVault(randomBytes(32));
let allowed = true;
const posts: string[] = [];
const app = createApp({
  db, vault, baseUrl: 'http://test', clientId: '1',
  api: {
    login: async () => ({ id: U, name: 'Test', guilds: [{ id: G, name: '<b>Serveur</b>', icon: null }] }),
    canManage: async (id) => allowed && id === G,
    guild: async () => ({ name: '<script>x</script>', channels: [{ id: C, name: 'secrets' }], roles: [{ id: R, name: 'Équipe' }] }),
    updateProfile: async () => {},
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
