import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aliasCommands, globalCommands, resolveCommand } from '../src/bot/commands.ts';
import { openDatabase } from '../src/core/db.ts';
import { renderLog } from '../src/core/log-sender.ts';
import { createPolls, parseChoices } from '../src/core/polls.ts';
import { TEXTS } from '../src/core/texts.ts';

test('toutes les commandes prévues, gestion réservée', () => {
  const all = globalCommands();
  assert.deepEqual(all.map((c) => c.name).sort(), ['appeal', 'checklogs', 'confess', 'confessban', 'confessunban', 'config', 'delete', 'help', 'poll', 'reply', 'report']);
  for (const c of all) assert.equal(Boolean(c.default_member_permissions), ['confessban', 'confessunban', 'config'].includes(c.name), c.name);
});
test('alias sans doublon ni nom réservé', () => {
  const s = { confessAliases: ['aveu', 'help'], replyAliases: ['aveu', 'écho'] };
  assert.deepEqual(aliasCommands(s).map((c) => c.name), ['aveu', 'écho']);
  assert.equal(resolveCommand('aveu', s), 'confess');
  assert.equal(resolveCommand('écho', s), 'reply');
});
test('français et anglais ont les mêmes variables', () => {
  const vars = (v: string) => (v.match(/\{\w+\}/g) ?? []).sort();
  for (const key of Object.keys(TEXTS.fr) as (keyof typeof TEXTS.fr)[]) assert.deepEqual(vars(TEXTS.en[key]), vars(TEXTS.fr[key]), key);
});
test('sondage : vote remplaçable, clôture et votes effacés', () => {
  const db = openDatabase(':memory:');
  const polls = createPolls(db);
  assert.equal(parseChoices('seul'), null);
  polls.open(1, { choices: parseChoices('a\nb\n\na')!, hours: 1, multiple: false, hidden: true }, 0);
  assert.ok(polls.vote(1, 'p', [0, 1], 1));
  assert.ok(polls.vote(1, 'p', [1], 2));
  assert.deepEqual(polls.state(1)!.counts, [0, 1]);
  assert.equal(polls.vote(1, 'q', [0], 3_600_000), false);
  assert.deepEqual(polls.close(1)!.counts, [0, 1]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM votes').get()!.n, 0);
});
test('les logs neutralisent les mentions', () => {
  assert.deepEqual(renderLog({ event: 'confession', exempt: true, fields: [{ key: 'text', value: '@everyone' }] }, 'fr').allowed_mentions, { parse: [] });
});
