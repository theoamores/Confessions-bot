import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addBlock, clearBlocks, isBlocked, listBlocks, removeBlock } from '../src/core/blocks.ts';
import { openDatabase } from '../src/core/db.ts';

test('blocage temporaire, levée et vidage', () => {
  const db = openDatabase(':memory:');
  addBlock(db, 'g', { fingerprint: 'p', expiresAt: 100 }, 1);
  assert.equal(isBlocked(db, 'g', 'p', 99), true);
  assert.equal(isBlocked(db, 'g', 'p', 100), false);
  assert.equal(isBlocked(db, 'autre', 'p', 50), false);
  assert.equal(removeBlock(db, 'g', { fingerprint: 'p' }), true);
  addBlock(db, 'g', { fingerprint: 'q' });
  assert.equal(clearBlocks(db, 'g'), 1);
});
test("un blocage par confession ne révèle pas l'auteur", () => {
  const db = openDatabase(':memory:');
  addBlock(db, 'g', { fingerprint: 'p', userId: '42', entryNumber: 7 });
  addBlock(db, 'g', { fingerprint: 'p', userId: '42' });
  const list = listBlocks(db, 'g');
  assert.equal(list.length, 1);
  assert.equal(list[0]!.label, 'Murmure n° 7');
  assert.ok(!JSON.stringify(list).includes('42'));
});
