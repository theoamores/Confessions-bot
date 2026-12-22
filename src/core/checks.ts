import { applyFilter } from './filter.ts';
import type { GuildSettings } from './settings.ts';

export interface SubmissionInput {
  kind: 'confession' | 'reply' | 'poll';
  text: string;
  hasAttachment: boolean;
  roleIds: string[];
  accountCreatedAt: number;
  lastSubmissionAt: number | null;
  blocked: boolean;
  now: number;
}
export type Refusal = 'disabled' | 'blocked' | 'role' | 'account-age' | 'cooldown' | 'filter' | 'attachment' | 'empty';
export type CheckResult =
  | { ok: true; text: string; needsReview: boolean; filtered: boolean }
  | { ok: false; reason: Refusal; retryAt?: number };

export function checkSubmission(input: SubmissionInput, settings: GuildSettings): CheckResult {
  const has = (roles: string[]) => input.roleIds.some((id) => roles.includes(id));
  if (!(input.kind === 'poll' ? settings.polls : settings.confessions)) return { ok: false, reason: 'disabled' };
  if (input.blocked) return { ok: false, reason: 'blocked' };
  if (has(settings.deniedRoles) || (settings.allowedRoles.length > 0 && !has(settings.allowedRoles))) return { ok: false, reason: 'role' };
  const oldEnoughAt = input.accountCreatedAt + settings.minAccountAgeSeconds * 1000;
  if (input.now < oldEnoughAt) return { ok: false, reason: 'account-age', retryAt: oldEnoughAt };
  const readyAt = (input.lastSubmissionAt ?? -Infinity) + settings.cooldownSeconds * 1000;
  if (input.now < readyAt) return { ok: false, reason: 'cooldown', retryAt: readyAt };
  const filtered = applyFilter(input.text, settings);
  if (filtered.action === 'reject') return { ok: false, reason: 'filter' };
  if (input.hasAttachment && !settings.attachments) return { ok: false, reason: 'attachment' };
  if (!input.text.trim() && !input.hasAttachment) return { ok: false, reason: 'empty' };
  return {
    ok: true, text: filtered.text, filtered: filtered.action !== 'pass',
    needsReview: settings.reviewChannel !== '' || filtered.action === 'review',
  };
}
