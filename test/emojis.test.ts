import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emojiOf, mark, syncEmojis } from '../src/bot/emojis.ts';

test('icônes : seules celles qui manquent sont envoyées, avec un secours avant', async () => {
  assert.equal(mark('confess', '✍️'), '✍️');
  assert.deepEqual(emojiOf('confess', '✍️'), { name: '✍️' });
  const items = [{ id: '1', name: 'braise_confess' }, { id: '2', name: 'autre' }], sent: string[] = [];
  const rest = { get: async () => ({ items }), post: async (_r: string, o: { body: { name: string; image: string } }) => { assert.match(o.body.image, /^data:image\/png;base64,/); assert.match(o.body.name, /^\w{2,32}$/); sent.push(o.body.name); return { id: `9${sent.length}` }; } };
  const first = await syncEmojis(rest as never, 'app');
  assert.ok(first.added >= 15 && !sent.includes('braise_confess'));
  assert.equal(mark('confess'), '<:braise_confess:1>');
  assert.equal((await syncEmojis(rest as never, 'app')).added, 0);
});
