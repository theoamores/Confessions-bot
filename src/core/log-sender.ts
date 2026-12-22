import type { DatabaseSync } from 'node:sqlite';
import type { Vault } from './crypto.ts';
import { buildLog, deliverLog, recordDeliveries, type DeliveryResult, type LogEvent, type LogPayload, type LogTarget } from './logs.ts';
import type { GuildSettings } from './settings.ts';
import { t } from './texts.ts';
import { parseWebhookUrl } from './webhook.ts';

const API = 'https://discord.com/api/v10';

export function renderLog(payload: LogPayload, locale: 'fr' | 'en') {
  const text = payload.fields.find((f) => f.key === 'text')?.value;
  const description = [payload.exempt && `*${t(locale, 'log.exempt')}*`, payload.detail, text].filter(Boolean).join('\n\n').slice(0, 4000);
  const image = payload.fields.find((f) => f.key === 'attachments')?.value.split('\n').find((url) => /^https:\/\/[^?]+\.(png|jpe?g|gif|webp)(\?|$)/i.test(url));
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: t(locale, `log.${payload.event}`) + (payload.number === undefined ? '' : ` · n° ${payload.number}`),
      color: 0x31566b, timestamp: new Date().toISOString(),
      ...(description && { description }),
      ...(payload.avatarUrl && { thumbnail: { url: payload.avatarUrl } }),
      ...(image && { image: { url: image } }),
      fields: payload.fields.filter((f) => f.key !== 'text').map((f) => ({ name: t(locale, `field.${f.key}`), value: f.value.slice(0, 1024), inline: f.key !== 'attachments' })),
    }],
  };
}

export function createLogSender(deps: { db: DatabaseSync; vault: Vault; token: string; fetch?: typeof fetch }) {
  const call = deps.fetch ?? fetch;
  async function post(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      const res = await call(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
      if (res.ok) return void (await res.body?.cancel());
      const wait = Number(res.headers.get('retry-after'));
      await res.body?.cancel();
      if (res.status !== 429 || attempt >= 2 || !(wait <= 10)) throw Object.assign(new Error('discord'), { status: res.status });
      await new Promise((done) => setTimeout(done, wait * 1000));
    }
  }
  return async function sendLog(guildId: string, event: LogEvent, s: GuildSettings, force = false): Promise<DeliveryResult[]> {
    if (!force && !s.logEvents.includes(event.name)) return [];
    const targets: LogTarget[] = [];
    if (s.logChannel) targets.push({ name: 'channel', send: (p) => post(`${API}/channels/${s.logChannel}/messages`, { authorization: `Bot ${deps.token}` }, renderLog(p, s.locale)) });
    if (s.logWebhookSealed) targets.push({ name: 'webhook', send: async () => {
      const ref = parseWebhookUrl(deps.vault.open(s.logWebhookSealed));
      if (!ref) throw new Error('webhook');
      // Sans wait=true, Discord répond « OK » même si le message n'a pas été enregistré.
      await post(`${API}/webhooks/${ref.id}/${ref.token}?wait=true`, {}, renderLog(buildLog(event, s, 'webhook'), s.locale));
    } });
    const results = await deliverLog(buildLog(event, s), targets);
    recordDeliveries(deps.db, guildId, results);
    return results;
  };
}
export type SendLog = ReturnType<typeof createLogSender>;
