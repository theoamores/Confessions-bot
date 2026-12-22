import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createVault } from '../src/core/crypto.ts';

const vault = createVault(randomBytes(32));
test('un texte chiffré se relit et ne se répète pas', () => {
  assert.equal(vault.open(vault.seal('élève 🌙')), 'élève 🌙');
  assert.notEqual(vault.seal('a'), vault.seal('a'));
});
test('un texte altéré ou une autre clé sont refusés', () => {
  const raw = Buffer.from(vault.seal('secret'), 'base64url');
  raw[raw.length - 1]! ^= 1;
  assert.throws(() => vault.open(raw.toString('base64url')));
  assert.throws(() => createVault(randomBytes(32)).open(vault.seal('secret')));
});
test("l'empreinte dépend du serveur", () => {
  assert.equal(vault.fingerprint('1', '9'), vault.fingerprint('1', '9'));
  assert.notEqual(vault.fingerprint('1', '9'), vault.fingerprint('2', '9'));
});
