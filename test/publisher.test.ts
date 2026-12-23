import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createPublisher, dress, PALETTE, type Gateway, type OutMessage } from '../src/bot/publisher.ts';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { createEntries } from '../src/core/entries.ts';
import { DEFAULTS, type GuildSettings } from '../src/core/settings.ts';

function setup(o: Partial<GuildSettings> = {}) {
  const db = openDatabase(':memory:');
  const entries = createEntries(db, createVault(randomBytes(32)));
  const sent: (OutMessage & { id: string; channelId: string })[] = [];
  const state = { fail: false, threads: 0 };
  const gateway: Gateway = {
    async send(channelId, message) {
      await new Promise((r) => setTimeout(r, Math.random() * 3));
      if (state.fail) throw new Error('salon supprimé');
      const id = `m${sent.length + 1}`;
      sent.push({ ...message, id, channelId });
      return id;
    },
    async setButtons(_c, id, buttons) { sent.find((m) => m.id === id)!.buttons = buttons; },
    async openThread() { return `fil${++state.threads}`; },
    async remove() {},
  };
  return { db, entries, sent, state, pub: createPublisher({ entries, gateway, settings: () => ({ ...DEFAULTS, ...o }) }) };
}
const entry = { guildId: 'g', channelId: 'c', kind: 'confession', authorId: '42' } as const;
const body = { text: 'bonjour', files: [] };

test('20 envois simultanés : numéros uniques, boutons sous le dernier seulement si demandé', async () => {
  const { pub, sent } = setup({ oldButtons: 'none' });
  const done = await Promise.all(Array.from({ length: 20 }, () => pub.publish(entry, body)));
  assert.deepEqual(done.map((d) => d.number).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.deepEqual(sent.filter((m) => m.buttons.length).map((m) => m.id), ['m20']);
});
test('les réponses partagent un seul fil', async () => {
  const { pub, sent, state } = setup();
  const root = await pub.publish(entry, body);
  const first = await pub.publish({ ...entry, kind: 'reply', parentId: root.id }, body);
  await pub.publish({ ...entry, kind: 'reply', parentId: first.id }, body);
  assert.equal(state.threads, 1);
  assert.deepEqual(sent.map((m) => m.channelId), ['c', 'fil1', 'fil1']);
  assert.ok(sent[0]!.buttons.length > 0);
});
test("un échec d'envoi ne perd pas de numéro", async () => {
  const { pub, state, entries } = setup();
  state.fail = true;
  await assert.rejects(pub.publish(entry, body));
  assert.equal(entries.lastSubmissionAt('g', '42'), null);
  state.fail = false;
  assert.equal((await pub.publish(entry, body)).number, 1);
});
test('double approbation : une publication, texte effacé', async () => {
  const { pub, sent, entries } = setup();
  const id = pub.submitForReview(entry, body);
  const results = await Promise.all([pub.approve(id), pub.approve(id)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(sent.length, 1);
  assert.equal(entries.body(id), null);
  assert.equal(pub.reject(id), false);
});
test('échec à la validation : la demande reste en attente ; refus : texte effacé', async () => {
  const { pub, state, entries, db } = setup();
  const id = pub.submitForReview(entry, body);
  state.fail = true;
  await assert.rejects(pub.approve(id));
  assert.equal(entries.get(id)!.status, 'pending');
  assert.equal(pub.reject(id), true);
  assert.equal(entries.body(id), null);
  assert.equal(entries.authorId(id), '42');
  assert.notEqual(db.prepare('SELECT author_sealed FROM entries').get()!.author_sealed, '42');
});
test('couleur fixe et bouton masqué', async () => {
  const { pub, sent } = setup({ color: '#0a0b0c', pollLabel: '' });
  await pub.publish(entry, body);
  assert.equal(sent[0]!.color, 0x0a0b0c);
  assert.deepEqual(sent[0]!.buttons.map((b) => b.action), ['confess', 'reply']);
});
test('fil ouvert automatiquement, puis fermé aux échos', async () => {
  const { pub, state, entries } = setup({ autoThread: true });
  const root = await pub.publish(entry, body);
  const reply = { ...entry, kind: 'reply', parentId: root.id } as const;
  await pub.publish(reply, body);
  assert.equal(state.threads, 1);
  entries.setLocked(root.id, true);
  await assert.rejects(pub.publish(reply, body));
  entries.setLocked(root.id, false);
  assert.equal((await pub.publish(reply, body)).number, 3);
});
test('avertissement de réponse et compteur anti-raid', async () => {
  const { pub, entries } = setup();
  await pub.publish(entry, body);
  assert.equal(entries.countSince('g', Date.now() - 1000), 1);
  assert.equal(entries.countSince('autre', 0), 0);
  assert.equal(entries.wantsNotice('p'), true);
  entries.setNotice('p', false);
  entries.setNotice('p', false);
  assert.equal(entries.wantsNotice('p'), false);
  entries.setNotice('p', true);
  assert.equal(entries.wantsNotice('p'), true);
});
test('les boutons restent sous les confessions précédentes', async () => {
  for (const [oldButtons, expected] of [['all', ['confess', 'poll', 'reply']], ['reply', ['reply']], ['none', []]] as const) {
    const { pub, sent } = setup({ oldButtons });
    await pub.publish(entry, body);
    await pub.publish(entry, body);
    assert.deepEqual(sent.map((m) => m.buttons.map((b) => b.action)), [[...expected], ['confess', 'poll', 'reply']]);
  }
});
test('boutons déjà disparus : remis en place', async () => {
  const { pub, sent } = setup();
  for (let n = 0; n < 3; n++) await pub.publish(entry, body);
  for (const m of sent) m.buttons = [];
  assert.equal(await pub.restoreButtons('g', 2), 2);
  assert.deepEqual(sent.map((m) => m.buttons.length), [0, 3, 3]);
});
test('apparence : palette, couleur des échos, numéro, date et image', async () => {
  const { pub, sent } = setup({ palette: ['#010203'], replyColor: '#0a0b0c', showNumber: false, showDate: true, titleIcon: false, bannerUrl: 'https://exemple.fr/a.png', textStyle: 'guillemets' });
  const root = await pub.publish(entry, body);
  await pub.publish({ ...entry, kind: 'reply', parentId: root.id }, body);
  const [a, b] = [sent[0]!, sent[1]!];
  assert.deepEqual([a.title, a.text, a.color, b.color, a.dated, a.image, a.icon], ['Murmure', '« bonjour »', 0x010203, 0x0a0b0c, true, 'https://exemple.fr/a.png', undefined]);
  const plain = setup();
  await plain.pub.publish(entry, body);
  assert.ok(PALETTE.map((c) => Number.parseInt(c.slice(1), 16)).includes(plain.sent[0]!.color));
});
test('mise en forme du texte, sans casser un message masqué ou trop long', () => {
  assert.equal(dress('a\nb', 'quote'), '> a\n> b');
  assert.equal(dress('a\n\nb', 'italic'), '*a*\n\n*b*');
  assert.equal(dress('||secret||', 'quote'), '||secret||');
  assert.equal(dress('\n'.repeat(2000) + 'a', 'quote').startsWith('>'), false);
});
