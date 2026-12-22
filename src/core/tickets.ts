import type { DatabaseSync } from 'node:sqlite';
import { removeBlock } from './blocks.ts';
import type { Vault } from './crypto.ts';

export interface Ticket { id: number; kind: 'report' | 'appeal'; number: number | null; text: string; reason: string }

export function openTickets(db: DatabaseSync, vault: Vault, scope: string): Ticket[] {
  return db.prepare("SELECT t.id, t.kind, t.body_sealed, e.number FROM tickets t LEFT JOIN entries e ON e.id = t.entry_id WHERE t.guild_id = ? AND t.status = 'open' ORDER BY t.id DESC LIMIT 100").all(scope)
    .map((r) => ({ id: Number(r.id), kind: r.kind as Ticket['kind'], number: r.number === null ? null : Number(r.number), ...(JSON.parse(vault.open(String(r.body_sealed))) as { text: string; reason: string }) }));
}
/** Classe une demande. `accept` lève aussi le blocage contesté. */
export function settleTicket(db: DatabaseSync, scope: string, id: unknown, action: unknown): boolean {
  const ticket = db.prepare("SELECT * FROM tickets WHERE id = ? AND guild_id = ? AND status = 'open'").get(Number(id) || 0, scope);
  if (!ticket) return false;
  if (ticket.kind === 'appeal' && action === 'accept') removeBlock(db, scope, { fingerprint: String(ticket.author_print) });
  db.prepare("UPDATE tickets SET status = 'closed', body_sealed = NULL WHERE id = ?").run(Number(ticket.id));
  return true;
}
