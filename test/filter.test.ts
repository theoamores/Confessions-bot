import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFilter, validateFilter } from '../src/core/filter.ts';

const f = (o = {}) => ({ filterWords: [], filterFragments: [], filterPatterns: [], filterAction: 'reject' as const, ...o });
test('mot exact contre fragment, avec accents et majuscules', () => {
  assert.equal(applyFilter('une VIPÈRE !', f({ filterWords: ['vipère'] })).action, 'reject');
  assert.equal(applyFilter('vipères', f({ filterWords: ['vipère'] })).action, 'pass');
  assert.equal(applyFilter('évipère', f({ filterWords: ['vipère'] })).action, 'pass');
  assert.equal(applyFilter('vipères', f({ filterFragments: ['vipère'] })).action, 'reject');
  assert.equal(applyFilter('a.b', f({ filterFragments: ['a.b'] })).action, 'reject');
  assert.equal(applyFilter('axb', f({ filterFragments: ['a.b'] })).action, 'pass');
});
test('masquage', () => {
  assert.equal(applyFilter('oh zut alors zut', { ...f({ filterWords: ['zut'] }), filterAction: 'mask' }).text, 'oh ••• alors •••');
});
test('regex invalide ou vide signalée avec sa ligne', () => {
  assert.deepEqual(validateFilter(['ok', '', '(', 'x*']).map((e) => e.line), [3, 4]);
});
test('un motif coûteux reste rapide', () => {
  const start = performance.now();
  applyFilter('a'.repeat(2000) + '!', f({ filterPatterns: ['(a+)+$'] }));
  assert.ok(performance.now() - start < 1000);
});
