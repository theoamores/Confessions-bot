const tails = new Map<string, Promise<unknown>>();

/** Exécute les tâches d'une même clé l'une après l'autre. */
export function runExclusive<T>(key: string, job: () => Promise<T>): Promise<T> {
  const result = (tails.get(key) ?? Promise.resolve()).then(job, job);
  const tail = result.catch(() => {}).then(() => { if (tails.get(key) === tail) tails.delete(key); });
  tails.set(key, tail);
  return result;
}
