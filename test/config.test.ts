import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { configCommands } from '../src/bot/config-commands.ts';
import { createConfig, parseDuration } from '../src/bot/config.ts';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { DEFAULTS, getSettings } from '../src/core/settings.ts';
import { getState } from '../src/core/state.ts';
import { openTickets } from '../src/core/tickets.ts';

const G = '100000000000000001', C = '200000000000000001', R = '400000000000000001', U = '300000000000000001';
function setup(o: { manager?: boolean; developer?: boolean } = {}) {
  const { manager = true, developer = false } = o;
  const db = openDatabase(':memory:'), vault = createVault(randomBytes(32));
  const config = createConfig({ client: { guilds: { cache: new Map() } } as never, db, vault, sendLog: async () => [], publisher: { restoreButtons: async (_g, n) => n }, baseUrl: 'http://test', isDeveloper: async () => developer });
  const base = () => {
    const said: { content?: string; embeds?: unknown[]; files?: unknown[] }[] = [];
    const say = async (m: never) => { said.push(m); };
    const i = { guildId: G, channelId: C, user: { id: U }, member: { permissions: { has: () => manager } }, deferred: false, said, modals: 0, reply: say, editReply: say, update: say, async deferReply() { i.deferred = true; }, async showModal() { i.modals++; }, isStringSelectMenu: () => true };
    return i;
  };
  async function run(sub: string, options: Record<string, unknown> = {}, commandName = 'config') {
    const get = (name: string) => options[name] ?? null, ref = (name: string) => (options[name] ? { id: options[name] } : null);
    const i = Object.assign(base(), { commandName, options: { getSubcommand: () => sub, getString: get, getBoolean: get, getInteger: get, getAttachment: get, getChannel: ref, getRole: ref, getUser: ref } });
    await config.command(i as never);
    return i;
  }
  return { db, vault, config, run, base, s: (c = '') => getSettings(db, G, c) };
}

test('chaque réglage du serveur est modifiable par commande', async () => {
  const { run, config, base, s } = setup();
  await run('channel-add', { channel: C });
  await run('general', { confessions: false, polls: false, files: false, 'auto-thread': true, 'reply-notices': false, 'old-buttons': 'reply', 'per-channel': true, language: 'en' });
  await run('limits', { cooldown: '2h', 'account-age': '3j', 'per-10-minutes': 9 });
  for (const list of ['allowedRoles', 'deniedRoles', 'exemptRoles']) await run('roles', { list, add: R });
  await run('hide-member', { user: U, hidden: true });
  await run('filter', { action: 'mask' });
  for (const list of ['filterWords', 'filterFragments', 'filterPatterns']) await run('filter', { list, add: 'zut' });
  await run('review', { channel: C, anonymous: false });
  await run('logs', { channel: C });
  await run('messages', { title: 'Mot', 'reply-title': 'Retour', footer: 'Fin', color: '#123456' });
  for (const button of ['confess', 'poll', 'reply']) await run('button', { button, text: button, color: 'danger', 'under-replies': false });
  await run('alias', { command: 'confessAliases', add: '/Aveu' });
  await run('alias', { command: 'replyAliases', add: 'écho' });
  for (const [customId, values] of [['cfg:fields:0', ['text']], ['cfg:events:0', ['report']]]) await config.component(Object.assign(base(), { customId, values }) as never);
  assert.equal((await run('webhook', { action: 'set' })).modals, 1);
  await config.modal(Object.assign(base(), { fields: { getTextInputValue: () => `https://discord.com/api/webhooks/123456789012345678/${'a'.repeat(68)}` } }) as never);
  const same = Object.keys(DEFAULTS).filter((k) => JSON.stringify(s()[k as 'locale']) === JSON.stringify(DEFAULTS[k as 'locale']));
  assert.deepEqual(same, []);
  assert.deepEqual([s().cooldownSeconds, s().minAccountAgeSeconds, s().confessAliases], [7200, 259200, ['aveu']]);
  const show = await run('show');
  assert.equal(show.said[0]!.embeds!.length, 1);
  assert.ok(!JSON.stringify(show.said).includes('a'.repeat(68)));
});
test('réglage limité à un salon, puis remis comme le serveur', async () => {
  const { run, s } = setup();
  await run('channel-add', { channel: C });
  assert.match((await run('messages', { footer: 'x', 'only-in': C })).said[0]!.content!, /per-channel/);
  await run('general', { 'per-channel': true });
  await run('messages', { footer: 'x', 'only-in': C });
  assert.deepEqual([s(C).footer, s().footer], ['x', '']);
  await run('channel-reset', { channel: C });
  assert.equal(s(C).footer, '');
});
test('valeurs refusées avec un message clair, sans rien changer', async () => {
  const { run, s } = setup();
  for (const [sub, options, expected] of [['limits', { cooldown: 'bientôt' }, /30m/], ['filter', { list: 'filterPatterns', add: '(' }, /ligne 1/], ['messages', { color: 'rouge' }, /RRGGBB/], ['alias', { command: 'confessAliases', add: 'config' }, /déjà pris/], ['messages', {}, /au moins une option/], ['logs', { enabled: true }, /salon/]] as const)
    assert.match((await run(sub, options)).said[0]!.content!, expected);
  assert.deepEqual(s(), DEFAULTS);
  await run('messages', { footer: 'x' });
  await run('messages', { footer: '-' });
  assert.equal(s().footer, '');
  assert.deepEqual([parseDuration('10'), parseDuration('1d'), parseDuration('0'), parseDuration('-1')], [600, 86400, 0, null]);
});
test('accès : gestion du serveur, et développeur pour le bot entier', async () => {
  const outsider = setup({ manager: false });
  await outsider.run('messages', { footer: 'x' });
  await outsider.config.component(Object.assign(outsider.base(), { customId: 'cfg:fields:0', values: [] }) as never);
  assert.deepEqual(outsider.s(), DEFAULTS);
  const manager = setup();
  await manager.run('status', { paused: true }, 'developer');
  assert.equal(getState(manager.db).paused, false);
  const developer = setup({ manager: false, developer: true });
  await developer.run('status', { paused: true, text: 'chut', presence: 'dnd' }, 'developer');
  assert.deepEqual([getState(developer.db).paused, getState(developer.db).activity, getState(developer.db).presence], [true, 'chut', 'dnd']);
});
test('signalement traité depuis Discord', async () => {
  const { db, vault, config, run, base } = setup();
  db.prepare("INSERT INTO tickets (guild_id, kind, author_print, body_sealed, created_at) VALUES (?, 'report', 'p', ?, 1)").run(G, vault.seal(JSON.stringify({ text: 'à voir', reason: '' })));
  assert.match(JSON.stringify((await run('tickets')).said), /à voir/);
  await config.component(Object.assign(base(), { customId: 'cfg:ticket:here:1:close' }) as never);
  assert.equal(openTickets(db, vault, G).length, 0);
});
test('limites de Discord : 25 sous-commandes, 25 options, 8000 caractères, textes de 100', () => {
  type Node = { name: string; description?: string; value?: string; options?: Node[]; choices?: Node[]; required?: boolean; name_localizations?: { fr: string }; description_localizations?: { fr: string } };
  const size = (n: Node): number => {
    const texts = [Math.max(n.name.length, n.name_localizations?.fr.length ?? 0), Math.max(n.description?.length ?? 0, n.description_localizations?.fr.length ?? 0)];
    assert.ok(texts.every((x) => x <= 100), n.name);
    assert.ok((n.options?.length ?? 0) <= 25 && (n.choices?.length ?? 0) <= 25, n.name);
    const required = (n.options ?? []).map((x) => Boolean(x.required));
    assert.deepEqual(required, [...required].sort((a, b) => Number(b) - Number(a)), `options obligatoires d'abord : ${n.name}`);
    return texts.reduce((a, b) => a + b, 0) + (n.value?.length ?? 0) + [...(n.options ?? []), ...(n.choices ?? [])].reduce((a, x) => a + size(x), 0);
  };
  for (const c of configCommands() as unknown as Node[]) assert.ok(size(c) <= 8000, `${c.name} : ${size(c)}`);
});
test('/config restore-buttons annonce le nombre de messages remis à jour', async () => {
  assert.match((await setup().run('restore-buttons')).said[0]!.content!, /20/);
});
