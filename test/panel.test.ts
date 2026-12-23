import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createPanel, PAGES, parseDuration, type Page } from '../src/bot/panel.ts';
import { addBlock, listBlocks } from '../src/core/blocks.ts';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { DEFAULTS, getSettings, saveSettings } from '../src/core/settings.ts';
import { getState } from '../src/core/state.ts';
import { openTickets } from '../src/core/tickets.ts';

const G = '100000000000000001', C = '200000000000000001', R = '400000000000000001', U = '300000000000000001';
type Json = { type: number; custom_id?: string; label?: string; url?: string; components?: Json[]; component?: Json; options?: { value: string }[] };
type View = { content?: string; embeds?: { toJSON(): unknown }[]; components?: { toJSON(): Json }[]; files?: unknown[] };

function setup(o: { manager?: boolean; developer?: boolean } = {}) {
  const access = { manager: true, developer: false, ...o };
  const db = openDatabase(':memory:'), vault = createVault(randomBytes(32)), left: string[] = [];
  const guild = { id: G, name: 'Test', memberCount: 3, channels: { cache: new Map([[C, { name: 'murmures' }]]) }, roles: { cache: new Map([[R, {}]]) }, members: { me: null, editMe: async () => {} }, leave: async () => { left.push(G); } };
  const panel = createPanel({ client: { guilds: { cache: new Map([[G, guild]]) } } as never, db, vault, sendLog: async () => [], publisher: { restoreButtons: async (_g, n) => n }, baseUrl: 'http://test.fr', isDeveloper: async () => access.developer });
  function make(customId = '', extra: object = {}) {
    const i = { guildId: G, guild, channelId: C, customId, user: { id: U }, member: { permissions: { has: () => access.manager } }, deferred: false, replied: false, view: null as View | null, whispers: [] as string[], modal: null as Json | null, isAnySelectMenu: () => true, values: [] as string[],
      async reply(m: View) { if (m.components) i.view = m; else i.whispers.push(m.content!); }, async followUp(m: View) { i.whispers.push(m.content!); }, async update(m: View) { i.view = m; }, async editReply(m: View) { i.view = m; }, async deferUpdate() { i.deferred = true; }, async showModal(m: { toJSON(): Json }) { i.modal = m.toJSON(); }, ...extra };
    return i;
  }
  const click = async (id: string, values: string[] = []) => { const i = make(id, { values }); await panel.click(i as never); return i; };
  const send = async (id: string, fields: Record<string, string>) => { const i = make(id, { fields: { getTextInputValue: (k: string) => fields[k] ?? '', getStringSelectValues: (k: string) => [fields[k]], getUploadedFiles: () => null } }); await panel.submit(i as never); return i; };
  const open = async () => { const i = make(); await panel.command(i as never); return i; };
  const render = (page: Page, scope = '') => panel.render({ guild: guild as never, page, scope, developer: access.developer }) as unknown as View;
  return { db, vault, access, left, click, send, open, render, s: (c = '') => getSettings(db, G, c) };
}
const parts = (v: View) => v.components!.map((r) => r.toJSON());
const ids = (v: View) => parts(v).flatMap((r) => r.components!.flatMap((c) => c.custom_id ?? []));

test('chaque réglage du serveur est accessible depuis le panneau', async () => {
  const { click, send, s } = setup();
  await click('cfg:pick:publish:0:channels', [C]);
  for (const k of ['confessions', 'polls', 'attachments', 'autoThread', 'replyNotices', 'advanced']) await click(`cfg:toggle:publish:0:${k}`);
  await click('cfg:toggle:protect:0:reviewAnonymous');
  await click('cfg:toggle:style:0:replyOnReplies');
  await click('cfg:pick:protect:0:reviewChannel', [C]);
  await click('cfg:pick:logs:0:logChannel', [C]);
  await click('cfg:pick:logs:0:logFields', ['text']);
  await click('cfg:pick:logs:0:logEvents', ['report']);
  for (const k of ['allowedRoles', 'deniedRoles']) await click(`cfg:pick:roles:0:${k}`, [R]);
  await click('cfg:pick:privacy:0:exemptRoles', [R]);
  await click('cfg:pick:privacy:0:exemptUsers', [U]);
  await click('cfg:pick:style:0:oldButtons', ['reply']);
  await send('cfg:save:protect:0:filter', { filterWords: 'zut\nzut\nflûte', filterFragments: 'a', filterPatterns: 'b+', filterAction: 'mask' });
  await send('cfg:save:protect:0:limits', { cooldownSeconds: '2h', minAccountAgeSeconds: '3j', burstLimit: '9' });
  await send('cfg:save:privacy:0:webhook', { url: `https://discord.com/api/webhooks/123456789012345678/${'a'.repeat(68)}` });
  await send('cfg:save:style:0:wording', { confessionTitle: 'Mot', replyTitle: 'Retour', footer: 'Fin', color: '#123456' });
  for (const k of ['confess', 'poll', 'reply']) await send(`cfg:save:style:0:${k}`, { label: k, style: 'danger' });
  await send('cfg:save:style:0:aliases', { confessAliases: '/Aveu', replyAliases: 'écho' });
  for (const k of ['showNumber', 'showDate', 'titleIcon', 'buttonIcons']) await click(`cfg:toggle:look:0:${k}`);
  await click('cfg:pick:look:0:textStyle', ['quote']);
  await send('cfg:save:look:0:colors', { palette: '#111111\n#222222', replyColor: '#333333', bannerUrl: 'https://exemple.fr/a.png' });
  await send('cfg:save:look:0:panel', { panelTitle: 'Viens', panelText: 'Ici' });
  await click('cfg:language:publish:0');
  assert.deepEqual(Object.keys(DEFAULTS).filter((k) => JSON.stringify(s()[k as 'locale']) === JSON.stringify(DEFAULTS[k as 'locale'])), []);
  assert.deepEqual([s().cooldownSeconds, s().minAccountAgeSeconds, s().filterWords, s().confessAliases], [7200, 259200, ['zut', 'flûte'], ['aveu']]);
});
test('toutes les pages et tous leurs formulaires respectent les limites de Discord', async () => {
  const { db, vault, render, click } = setup({ developer: true });
  saveSettings(db, G, { channels: [C], advanced: true, logChannel: C, reviewChannel: C, footer: 'x'.repeat(1500), confessionTitle: 'x'.repeat(150), exemptUsers: [U], allowedRoles: [R, '499999999999999999'], logWebhookSealed: vault.seal(`https://discord.com/api/webhooks/123456789012345678/${'a'.repeat(68)}`) }, U);
  addBlock(db, G, { fingerprint: 'p', userId: U, reason: 'r'.repeat(300) });
  addBlock(db, '*', { fingerprint: 'p', userId: U });
  db.prepare("INSERT INTO tickets (guild_id, kind, author_print, body_sealed, created_at) VALUES (?, 'appeal', 'p', ?, 1)").run(G, vault.seal(JSON.stringify({ text: 'x'.repeat(5000), reason: 'r' })));
  let forms = 0;
  for (const page of PAGES) for (const scope of ['', C]) {
    const view = render(page, scope), rows = parts(view), all = ids(view);
    assert.ok(rows.length >= 1 && rows.length <= 5, `${page} : ${rows.length} rangées`);
    assert.ok(rows.every((r) => r.components!.length <= 5));
    assert.equal(new Set(all).size, all.length, `identifiants uniques : ${page}`);
    assert.ok(all.every((x) => x.length <= 100));
    assert.ok(JSON.stringify(view.embeds!.map((e) => e.toJSON())).length < 6000, page);
    assert.ok(!JSON.stringify(view).includes('a'.repeat(68)));
    for (const id of all.filter((x) => x.startsWith('cfg:form:'))) {
      const { modal, whispers } = await click(id);
      assert.ok(modal, `${id} ${whispers.join()}`);
      assert.ok(modal.components!.length <= 5 && modal.components!.every((c) => c.label!.length <= 45), id);
      forms++;
    }
  }
  assert.ok(forms >= 13);
});
test('navigation et réglage d’un seul salon', async () => {
  const { click, open, s } = setup();
  assert.ok(ids((await open()).view!).includes('cfg:go:home:0'));
  assert.ok(ids((await click('cfg:go:home:0', ['publish'])).view!).includes('cfg:pick:publish:0:channels'));
  await click('cfg:pick:publish:0:channels', [C]);
  await click('cfg:toggle:publish:0:advanced');
  const scoped = (await click('cfg:scope:publish:0', [C])).view!;
  assert.ok(ids(scoped).includes(`cfg:toggle:publish:${C}:polls`) && !ids(scoped).some((x) => x.includes('channels')));
  await click(`cfg:toggle:publish:${C}:polls`);
  assert.deepEqual([s(C).polls, s().polls], [false, true]);
  assert.equal(ids((await click('cfg:ask:data:0:channels')).view!).length, 2);
  assert.equal(s(C).polls, false);
  await click('cfg:sure:data:0:channels');
  assert.equal(s(C).polls, true);
});
test('valeur refusée : message à part, panneau et réglages intacts', async () => {
  const { send, s } = setup();
  for (const [id, fields, expected] of [['protect:0:limits', { cooldownSeconds: 'bientôt' }, /30m/], ['protect:0:filter', { filterPatterns: 'ok\n(', filterAction: 'mask' }, /ligne 2/], ['style:0:wording', { confessionTitle: 'a', replyTitle: 'b', color: 'rouge' }, /RRGGBB/], ['style:0:aliases', { confessAliases: 'config' }, /déjà pris/], ['look:0:colors', { palette: 'bleu' }, /RRGGBB/], ['look:0:colors', { bannerUrl: 'http://exemple.fr' }, /https/], ['privacy:0:webhook', { url: 'https://exemple.fr' }, /discord\.com/]] as const) {
    const i = await send(`cfg:save:${id}`, fields);
    assert.match(i.whispers[0]!, expected);
    assert.equal(i.view, null);
  }
  assert.deepEqual(s(), DEFAULTS);
  assert.deepEqual([parseDuration('10'), parseDuration('1d'), parseDuration(''), parseDuration('-1')], [600, 86400, 0, null]);
});
test('droits revérifiés à chaque clic ; page développeur réservée', async () => {
  const { db, click, send, open, access, left, s } = setup();
  assert.ok(!JSON.stringify(parts((await open()).view!)).includes('"developer"'));
  await click('cfg:pause:developer:0');
  await click('cfg:pause:home:0');
  await send('cfg:save:home:0:status', { activity: 'pirate' });
  assert.deepEqual([getState(db).paused, getState(db).activity], [false, '']);
  access.manager = false;
  assert.equal((await click('cfg:toggle:publish:0:polls')).whispers.length, 1);
  assert.equal((await open()).view, null);
  assert.equal(s().polls, true);
  access.developer = true;
  await click('cfg:toggle:publish:0:polls');
  await click('cfg:pause:developer:0');
  await send('cfg:save:developer:0:status', { activity: 'chut', presence: 'dnd' });
  assert.deepEqual([s().polls, getState(db).paused, getState(db).activity, getState(db).presence], [false, true, 'chut', 'dnd']);
  await send('cfg:save:developer:0:leave', { server: G, name: 'test' });
  assert.deepEqual(left, []);
  await send('cfg:save:developer:0:leave', { server: G, name: 'Test' });
  assert.deepEqual(left, [G]);
});
test('blocages et demandes depuis le panneau', async () => {
  const { db, vault, click } = setup();
  await click('cfg:block:blocks:0', [U]);
  assert.equal(listBlocks(db, G).length, 1);
  await click('cfg:unblock:blocks:0', [String(listBlocks(db, G)[0]!.id)]);
  assert.equal(listBlocks(db, G).length, 0);
  db.prepare("INSERT INTO tickets (guild_id, kind, author_print, body_sealed, created_at) VALUES (?, 'report', 'p', ?, 1)").run(G, vault.seal(JSON.stringify({ text: 'à voir', reason: '' })));
  await click('cfg:ticket:tickets:0:1:close');
  assert.equal(openTickets(db, vault, G).length, 0);
});
