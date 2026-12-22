import type { DatabaseSync } from 'node:sqlite';
import type { PollBody } from './entries.ts';

export interface PollState { choices: string[]; multiple: boolean; hidden: boolean; closesAt: number; closed: boolean; counts: number[]; voters: number }

/** Lit les choix saisis, un par ligne. Renvoie null s'ils ne conviennent pas. */
export function parseChoices(raw: string): string[] | null {
  const choices = [...new Set(raw.split('\n').map((c) => c.trim()).filter(Boolean))];
  return choices.length >= 2 && choices.length <= 10 && choices.every((c) => [...c].length <= 55) ? choices : null;
}

export function createPolls(db: DatabaseSync) {
  function state(entryId: number): PollState | null {
    const row = db.prepare('SELECT * FROM polls WHERE entry_id = ?').get(entryId);
    if (!row) return null;
    const choices = JSON.parse(String(row.choices)) as string[];
    const counts = choices.map(() => 0);
    for (const v of db.prepare('SELECT choice, count(*) AS n FROM votes WHERE entry_id = ? GROUP BY choice').all(entryId)) counts[Number(v.choice)] = Number(v.n);
    const voters = Number(db.prepare('SELECT count(DISTINCT voter_print) AS n FROM votes WHERE entry_id = ?').get(entryId)!.n);
    return { choices, counts, voters, multiple: row.multiple === 1, hidden: row.hidden === 1, closed: row.closed === 1, closesAt: Number(row.closes_at) };
  }
  return {
    state,
    open(entryId: number, poll: PollBody, now = Date.now()): void {
      db.prepare('INSERT OR REPLACE INTO polls (entry_id, choices, multiple, hidden, closes_at) VALUES (?, ?, ?, ?, ?)')
        .run(entryId, JSON.stringify(poll.choices), poll.multiple ? 1 : 0, poll.hidden ? 1 : 0, now + poll.hours * 3_600_000);
    },
    vote(entryId: number, voterPrint: string, picks: number[], now = Date.now()): boolean {
      const poll = state(entryId);
      if (!poll || poll.closed || now >= poll.closesAt) return false;
      const valid = [...new Set(picks)].filter((p) => Number.isInteger(p) && p >= 0 && p < poll.choices.length).slice(0, poll.multiple ? 10 : 1);
      if (!valid.length) return false;
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM votes WHERE entry_id = ? AND voter_print = ?').run(entryId, voterPrint);
        for (const p of valid) db.prepare('INSERT INTO votes VALUES (?, ?, ?)').run(entryId, voterPrint, p);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return true;
    },
    due: (now = Date.now()): number[] => db.prepare("SELECT p.entry_id AS id FROM polls p JOIN entries e ON e.id = p.entry_id WHERE p.closed = 0 AND p.closes_at <= ? AND e.status = 'published'").all(now).map((r) => Number(r.id)),
    /** Une fois clos, le sondage ne garde que ses totaux dans le message : les votes sont effacés. */
    close(entryId: number): PollState | null {
      const final = state(entryId);
      db.prepare('UPDATE polls SET closed = 1 WHERE entry_id = ?').run(entryId);
      db.prepare('DELETE FROM votes WHERE entry_id = ?').run(entryId);
      return final && { ...final, closed: true };
    },
  };
}
export type Polls = ReturnType<typeof createPolls>;
