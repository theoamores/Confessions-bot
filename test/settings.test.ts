import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from '../src/core/db.ts';
import { DEFAULTS, getSettings, saveSettings } from '../src/core/settings.ts';

const G = '100000000000000001', C = '200000000000000001', A = '300000000000000001';
test('valeurs par défaut', () => {
  const s = getSettings(openDatabase(':memory:'), G);
  assert.deepEqual(s, DEFAULTS);
  assert.equal(s.cooldownSeconds, 0);
  assert.ok(s.logFields.includes('mention'));
});
test('un salon hérite du serveur en mode avancé seulement', () => {
  const db = openDatabase(':memory:');
  saveSettings(db, G, { footer: 'serveur', cooldownSeconds: 60 }, A);
  saveSettings(db, G, { footer: 'salon' }, A, C);
  assert.equal(getSettings(db, G, C).footer, 'serveur');
  saveSettings(db, G, { advanced: true }, A);
  assert.equal(getSettings(db, G, C).footer, 'salon');
  assert.equal(getSettings(db, G, C).cooldownSeconds, 60);
  assert.throws(() => saveSettings(db, G, { exemptUsers: [A] }, A, C));
});
test('limites et valeurs invalides', () => {
  const db = openDatabase(':memory:');
  saveSettings(db, G, { confessLabel: 'x'.repeat(80), channels: Array.from({ length: 40 }, (_, i) => String(200000000000000000n + BigInt(i))) }, A);
  for (const bad of [{ confessLabel: 'x'.repeat(81) }, { footer: 'x'.repeat(1501) }, { color: 'rouge' }, { cooldownSeconds: -1 }, { channels: ['abc'] }, { premium: true }, { logFields: ['iban'] }])
    assert.throws(() => saveSettings(db, G, bad as never, A), JSON.stringify(bad));
});
test("l'historique liste les réglages modifiés, sans valeur", () => {
  const db = openDatabase(':memory:');
  saveSettings(db, G, { footer: 'texte privé' }, A);
  saveSettings(db, G, { footer: 'texte privé' }, A);
  const rows = db.prepare('SELECT * FROM settings_history').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.fields, 'footer');
  assert.ok(!JSON.stringify(rows).includes('privé'));
});
