import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLog, deliverLog, willIdentify, type Author } from '../src/core/logs.ts';
import { DEFAULTS, LOG_FIELDS, type GuildSettings } from '../src/core/settings.ts';
import { maskWebhook, parseWebhookUrl } from '../src/core/webhook.ts';

const author: Author = { id: '424242424242424242', name: 'Camille', avatarUrl: 'https://cdn/visage.png', createdAt: 1_600_000_000_000, joinedAt: 1_700_000_000_000, roleIds: ['r1'] };
const event = { name: 'confession', number: 3, author, text: 'bonjour', attachments: ['https://cdn/a.png'], channelId: '1', link: 'https://lien', moderatorId: '9' } as const;
const full = { ...event, attachments: [...event.attachments] };
const s = (o: Partial<GuildSettings> = {}): GuildSettings => ({ ...DEFAULTS, logChannel: '1', ...o });

test('chaque information suit son réglage', () => {
  const all = buildLog(full, s());
  assert.equal(all.avatarUrl, author.avatarUrl);
  for (const field of LOG_FIELDS) {
    const only = buildLog(full, s({ logFields: [field] }));
    if (field === 'avatar') { assert.ok(only.avatarUrl); assert.equal(only.fields.length, 0); }
    else { assert.deepEqual(only.fields.map((f) => f.key), [field]); assert.equal(only.avatarUrl, undefined); }
  }
});
test("un membre exempté ne laisse aucune trace d'identité", () => {
  for (const o of [{ exemptUsers: [author.id] }, { exemptRoles: ['r1'] }]) {
    const log = buildLog(full, s(o));
    const raw = JSON.stringify(log);
    assert.equal(log.exempt, true);
    for (const trace of [author.id, author.name, 'visage', '1600000000', '1700000000']) assert.ok(!raw.includes(trace), trace);
    assert.ok(raw.includes('bonjour'));
    assert.equal(willIdentify(author, s({ ...o, reviewChannel: '1', reviewAnonymous: false })), false);
  }
});
test('le webhook montre un membre masqué dans le salon, et ce membre en est informé', () => {
  for (const o of [{ exemptUsers: [author.id] }, { exemptRoles: ['r1'] }]) {
    const hooked = s({ ...o, logWebhookSealed: 'x' });
    assert.ok(!JSON.stringify(buildLog(full, hooked, 'channel')).includes(author.id));
    const log = buildLog(full, hooked, 'webhook');
    assert.equal(log.exempt, false);
    assert.ok(JSON.stringify(log).includes(author.id));
    assert.equal(willIdentify(author, hooked), true);
    assert.equal(willIdentify(author, { ...hooked, logFields: ['text'] }), false);
  }
});
test("l'avertissement suit les réglages", () => {
  assert.equal(willIdentify(author, s()), true);
  assert.equal(willIdentify(author, { ...DEFAULTS }), false);
  assert.equal(willIdentify(author, s({ logFields: ['text'] })), false);
  assert.equal(willIdentify(author, { ...DEFAULTS, reviewChannel: '1', reviewAnonymous: false }), true);
});
test('seuls les webhooks Discord sont acceptés', () => {
  const tail = `/api/webhooks/123456789012345678/${'a'.repeat(68)}`;
  const ref = parseWebhookUrl(`https://discord.com${tail}`);
  assert.ok(ref);
  assert.ok(!maskWebhook(ref).includes(ref.token));
  for (const bad of [`http://discord.com${tail}`, `https://discord.com.exemple.fr${tail}`, `https://exemple.fr${tail}`, `https://discord.com@exemple.fr${tail}`, `https://discord.com:8443${tail}`, 'https://discord.com/api/users/1', 'texte'])
    assert.equal(parseWebhookUrl(bad), null, bad);
});
test("une destination en échec n'arrête pas l'autre et ne divulgue rien", async () => {
  let sent = 0;
  const results = await deliverLog(buildLog(full, s()), [
    { name: 'webhook', send: async () => { throw Object.assign(new Error('https://discord.com/api/webhooks/1/JETON'), { code: 10015 }); } },
    { name: 'channel', send: async () => { sent++; } },
  ]);
  assert.equal(sent, 1);
  assert.match(results[0]!.error!, /introuvable/);
  assert.equal(results[1]!.error, null);
  assert.ok(!JSON.stringify(results).includes('JETON'));
});
