import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createHandler } from '../src/bot/interactions.ts';
import { createPublisher, type Gateway } from '../src/bot/publisher.ts';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { createEntries } from '../src/core/entries.ts';
import { createPolls } from '../src/core/polls.ts';
import { getSettings, saveSettings } from '../src/core/settings.ts';
import { getState } from '../src/core/state.ts';

const G = '100000000000000001', C = '200000000000000001', U = '300000000000000001';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fail = (code: number) => Object.assign(new Error('discord'), { code });

function setup(developer = false) {
  const db = openDatabase(':memory:');
  const vault = createVault(randomBytes(32));
  const entries = createEntries(db, vault);
  const dms: { id: string; content: string }[] = [];
  const state = { delay: 0, removeCode: 0, sendCode: 0, deadThread: '', threads: 0, sent: 0 };
  const gateway: Gateway = {
    async send(channelId) {
      await wait(state.delay);
      if (state.sendCode) throw fail(state.sendCode);
      if (channelId === state.deadThread) throw fail(10003);
      return `${900000000000000000n + BigInt(++state.sent)}`;
    },
    async setButtons() {},
    async openThread() { return `fil${++state.threads}`; },
    async remove() { if (state.removeCode) throw fail(state.removeCode); },
  };
  saveSettings(db, G, { channels: [C] }, U);
  const publisher = createPublisher({ entries, gateway, settings: (g, c) => getSettings(db, g, c) });
  const handle = createHandler({ client: { guilds: { cache: new Map() }, users: { send: async (id: string, m: { content: string }) => { dms.push({ id, content: m.content }); } } } as never, db, vault, entries, polls: createPolls(db), publisher, sendLog: async () => [], baseUrl: '', isDeveloper: async () => developer });
  /** Interaction factice qui note chaque réponse, comme le ferait Discord. */
  function make(kind: 'button' | 'modal' | 'command', extra: Record<string, unknown> = {}) {
    const said: string[] = [];
    const i = {
      type: 3, guildId: G, channelId: C, customId: '', guild: { name: 'Test' }, deferred: false, replied: false, said, ackAt: 0, modals: 0,
      user: { id: U, tag: 'x', createdTimestamp: 0 },
      member: { id: U, guild: { id: G }, roles: { cache: new Map() }, permissions: { has: () => true }, user: { tag: 'x', createdTimestamp: 0 }, displayAvatarURL: () => '', joinedTimestamp: 0 },
      message: { id: '1', attachments: new Map(), edit: async () => {} },
      inCachedGuild: () => true, isRepliable: () => true,
      isChatInputCommand: () => kind === 'command', isMessageContextMenuCommand: () => false, isStringSelectMenu: () => false, isModalSubmit: () => kind === 'modal', isButton: () => kind === 'button',
      fields: { fields: new Map([['text', {}]]), getTextInputValue: () => 'bonjour' },
      async deferReply() { i.deferred = true; i.ackAt = performance.now(); },
      async reply(o: { content: string }) { i.replied = true; said.push(o.content); },
      async editReply(o: string | { content: string }) { i.replied = true; said.push(typeof o === 'string' ? o : o.content); },
      async followUp(o: { content: string }) { said.push(o.content); },
      async showModal() { i.modals++; i.replied = true; },
      ...extra,
    };
    return i;
  }
  return { db, vault, dms, entries, publisher, state, handle: (i: unknown) => handle(i as never), make };
}
const entry = { guildId: G, channelId: C, kind: 'confession', authorId: U } as const;
const body = { text: 'bonjour', files: [] };
const link = (name: string, value: string) => ({ commandName: name, options: { getString: () => value, getChannel: () => null } });

test('deux envois rapprochés : Discord reçoit une réponse aussitôt pour les deux', async () => {
  const { handle, make, state } = setup();
  state.delay = 250;
  const [a, b] = [make('modal', { customId: `send:confession:${C}:0` }), make('modal', { customId: `send:confession:${C}:0` })];
  const start = performance.now();
  await Promise.all([handle(a), handle(b)]);
  assert.ok(b.ackAt - start < 100, `réponse après ${Math.round(b.ackAt - start)} ms`);
  assert.equal(state.sent, 2);
});
test('double bot : signalé au développeur, sans message parasite au membre', async () => {
  const { handle, make, db } = setup();
  const i = make('button', { customId: 'open:confess', showModal: async () => { throw fail(40060); } });
  await handle(i);
  assert.deepEqual(i.said, []);
  assert.ok(Date.now() - (getState(db).duplicateAt ?? 0) < 1000);
});
test('un bouton inconnu ou périmé répond toujours', async () => {
  const { handle, make } = setup();
  for (const customId of ['ancien:bouton', 'open:autre', 'accept:999', 'decline:999']) {
    const i = make('button', { customId });
    await handle(i);
    assert.equal(i.said.length, 1, customId);
  }
});
test('message déjà supprimé à la main : /remove le retire quand même', async () => {
  const { handle, make, publisher, state, entries } = setup();
  const done = await publisher.publish(entry, body);
  state.removeCode = 10008;
  const i = make('command', link('remove', '1'));
  await handle(i);
  assert.equal(entries.get(done.id)!.status, 'removed');
  assert.match(i.said[0]!, /supprimé/);
});
test('fil supprimé à la main : la réponse suivante en rouvre un', async () => {
  const { publisher, state } = setup();
  const root = await publisher.publish(entry, body);
  await publisher.publish({ ...entry, kind: 'reply', parentId: root.id }, body);
  state.deadThread = 'fil1';
  const reply = await publisher.publish({ ...entry, kind: 'reply', parentId: root.id }, body);
  assert.equal(reply.channelId, 'fil2');
});
test('réponse à un murmure disparu : message clair', async () => {
  const { handle, make, publisher, state } = setup();
  const root = await publisher.publish(entry, body);
  state.sendCode = 10008;
  const i = make('modal', { customId: `send:reply:${root.id}:0` });
  await handle(i);
  assert.match(i.said.at(-1)!, /retrouve pas/);
});
test('/confess dans un fil vise le salon parent', async () => {
  const { handle, make, db } = setup();
  saveSettings(db, G, { channels: [C, '200000000000000002'] }, U);
  const i = make('command', { ...link('confess', ''), channelId: '700000000000000001', channel: { isThread: () => true, parentId: C } });
  await handle(i);
  assert.equal(i.modals, 1);
});
test('sans permission : membre refusé, développeur accepté', async () => {
  for (const developer of [false, true]) {
    const { handle, make, publisher, entries } = setup(developer);
    const done = await publisher.publish(entry, body);
    const i = make('command', link('remove', '1'));
    i.member.permissions.has = () => false;
    await handle(i);
    assert.equal(entries.get(done.id)!.status, developer ? 'removed' : 'published');
  }
});
test('écho : MP par défaut, coupé par le membre depuis le MP ou par le serveur', async () => {
  const { handle, make, publisher, dms, entries, vault, db } = setup();
  const author = '500000000000000001';
  const root = await publisher.publish({ ...entry, authorId: author }, body);
  const echo = async () => { await handle(make('modal', { customId: `send:reply:${root.id}:0` })); await wait(5); };
  await echo();
  assert.deepEqual(dms.map((m) => m.id), [author]);
  assert.match(dms[0]!.content, /fait écho.*bonjour/s);
  const click = (action: string) => handle(make('button', { customId: `${action}:${G}`, user: { id: author }, inCachedGuild: () => false, update: async () => {} }));
  await click('mute');
  assert.equal(entries.wantsNotice(vault.fingerprint(G, author)), false);
  await echo();
  assert.equal(dms.length, 1);
  await click('unmute');
  await echo();
  assert.equal(dms.length, 2);
  saveSettings(db, G, { replyNotices: false }, U);
  await echo();
  assert.equal(dms.length, 2);
});
test('se répondre à soi-même n’envoie pas de MP', async () => {
  const { handle, make, publisher, dms } = setup();
  const root = await publisher.publish(entry, body);
  await handle(make('modal', { customId: `send:reply:${root.id}:0` }));
  await wait(5);
  assert.equal(dms.length, 0);
});
