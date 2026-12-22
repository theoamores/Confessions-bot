import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFormId, submissionForm } from '../src/bot/forms.ts';

test("l'avertissement est affiché avant l'envoi", () => {
  for (const kind of ['confession', 'reply', 'poll'] as const) for (const identified of [true, false]) {
    const json = submissionForm({ kind, target: '12', identified }, 'fr', true).toJSON();
    assert.ok(json.components.length <= 5);
    assert.match(JSON.stringify(json.components[0]), /Vos confessions privées/);
    assert.equal(/visible par la modération/.test(JSON.stringify(json.components[0])), identified);
    assert.deepEqual(readFormId(json.custom_id), { kind, target: '12', identified });
  }
});
