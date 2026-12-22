import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { createVault } from '../src/core/crypto.ts';
import { openDatabase } from '../src/core/db.ts';
import { createLogSender } from '../src/core/log-sender.ts';
import { DEFAULTS } from '../src/core/settings.ts';

test('même événement : nom envoyé au webhook, jamais au salon pour un membre masqué', async () => {
  const vault = createVault(randomBytes(32));
  const sent: { url: string; body: string }[] = [];
  const send = createLogSender({ db: openDatabase(':memory:'), vault, token: 'x', fetch: async (url, init) => { sent.push({ url: String(url), body: String(init?.body) }); return new Response('{}'); } });
  const id = '424242424242424242';
  const s = { ...DEFAULTS, exemptUsers: [id], logChannel: '200000000000000001', logWebhookSealed: vault.seal(`https://discord.com/api/webhooks/123456789012345678/${'a'.repeat(68)}`) };
  await send('g', { name: 'confession', text: 'bonjour', author: { id, name: 'Camille', avatarUrl: 'https://cdn/v.png', createdAt: 1, joinedAt: 1, roleIds: [] } }, s);
  const to = (part: string) => sent.find((x) => x.url.includes(part))!.body;
  assert.ok(to('/webhooks/').includes(id) && to('/webhooks/').includes('Camille'));
  assert.ok(!to('/channels/').includes(id) && !to('/channels/').includes('Camille'));
  assert.ok(to('/channels/').includes('bonjour'));
});
