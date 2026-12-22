import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSubmission, type SubmissionInput } from '../src/core/checks.ts';
import { DEFAULTS, type GuildSettings } from '../src/core/settings.ts';

const now = 1_800_000_000_000;
const input: SubmissionInput = { kind: 'confession', text: 'zut', hasAttachment: true, roleIds: ['r'], accountCreatedAt: now - 1000, lastSubmissionAt: now - 1000, blocked: true, now };
test('les refus suivent leur ordre', () => {
  const s: GuildSettings = { ...DEFAULTS, confessions: false, deniedRoles: ['r'], minAccountAgeSeconds: 60, cooldownSeconds: 60, filterWords: ['zut'], attachments: false };
  const i = { ...input };
  const next = () => { const r = checkSubmission(i, s); return r.ok ? 'ok' : r.reason; };
  assert.equal(next(), 'disabled'); s.confessions = true;
  assert.equal(next(), 'blocked'); i.blocked = false;
  assert.equal(next(), 'role'); s.deniedRoles = [];
  assert.equal(next(), 'account-age'); s.minAccountAgeSeconds = 0;
  assert.equal(next(), 'cooldown'); s.cooldownSeconds = 0;
  assert.equal(next(), 'filter'); s.filterWords = [];
  assert.equal(next(), 'attachment'); s.attachments = true;
  assert.equal(next(), 'ok');
});
test('validation, premier envoi, texte vide et rôle requis', () => {
  const i = { ...input, blocked: false, lastSubmissionAt: null };
  const r = checkSubmission(i, { ...DEFAULTS, cooldownSeconds: 60, filterWords: ['zut'], filterAction: 'review' });
  assert.ok(r.ok && r.needsReview);
  assert.equal(checkSubmission({ ...i, text: ' ', hasAttachment: false }, DEFAULTS).ok, false);
  assert.equal(checkSubmission(i, { ...DEFAULTS, allowedRoles: ['autre'] }).ok, false);
});
