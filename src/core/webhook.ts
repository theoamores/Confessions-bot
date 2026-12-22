export interface WebhookRef { id: string; token: string }
const HOSTS = new Set(['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com']);

export function parseWebhookUrl(value: string): WebhookRef | null {
  let url: URL;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== 'https:' || !HOSTS.has(url.hostname) || url.port || url.username || url.password) return null;
  const match = /^\/api(?:\/v\d+)?\/webhooks\/(\d{17,20})\/([\w-]{30,100})\/?$/.exec(url.pathname);
  return match ? { id: match[1]!, token: match[2]! } : null;
}

export const maskWebhook = (ref: WebhookRef): string => `Webhook …${ref.id.slice(-4)}`;
