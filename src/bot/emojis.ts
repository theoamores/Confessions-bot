import { readdirSync, readFileSync } from 'node:fs';
import { Routes, type REST } from 'discord.js';

const FOLDER = new URL('../../public/emojis/', import.meta.url);
// Changer ce préfixe à chaque nouvelle série : les anciens messages gardent leurs icônes.
const PREFIX = 'braise_';
const known = new Map<string, string>();

/** Envoie à l'application Discord les icônes qui lui manquent. N'en supprime et n'en remplace jamais. */
export async function syncEmojis(rest: Pick<REST, 'get' | 'post'>, applicationId: string): Promise<{ added: number; total: number }> {
  const { items } = (await rest.get(Routes.applicationEmojis(applicationId))) as { items: { id: string; name: string }[] };
  for (const e of items) if (e.name.startsWith(PREFIX)) known.set(e.name.slice(PREFIX.length), e.id);
  let added = 0;
  for (const file of readdirSync(FOLDER).filter((f) => f.endsWith('.png'))) {
    const name = file.slice(0, -4);
    if (known.has(name)) continue;
    const image = `data:image/png;base64,${readFileSync(new URL(file, FOLDER)).toString('base64')}`;
    const made = (await rest.post(Routes.applicationEmojis(applicationId), { body: { name: PREFIX + name, image } })) as { id: string };
    known.set(name, made.id);
    added++;
  }
  return { added, total: known.size };
}
/** Icône dans un texte ; le caractère de secours sert tant que Discord n'a pas les icônes. */
export const mark = (name: string, fallback = '') => (known.has(name) ? `<:${PREFIX}${name}:${known.get(name)}>` : fallback);
/** Icône d'un bouton ou d'un choix de menu. */
export const emojiOf = (name: string, fallback?: string) => (known.has(name) ? { id: known.get(name)!, name: PREFIX + name } : fallback ? { name: fallback } : undefined);
