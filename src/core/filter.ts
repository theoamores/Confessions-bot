import { RE2JS } from 're2js';
import type { GuildSettings } from './settings.ts';

type FilterSettings = Pick<GuildSettings, 'filterWords' | 'filterFragments' | 'filterPatterns' | 'filterAction'>;
export interface FilterResult { action: 'pass' | 'reject' | 'review' | 'mask'; text: string }

const FLAGS = RE2JS.CASE_INSENSITIVE;
const clean = (list: string[]) => list.map((v) => v.trim().normalize('NFC')).filter(Boolean);

export function validateFilter(patterns: string[]): { line: number; message: string }[] {
  return patterns.flatMap((source, index) => {
    if (!source.trim()) return [];
    try {
      const pattern = RE2JS.compile(source.trim(), FLAGS);
      return pattern.matcher('').find() ? [{ line: index + 1, message: 'Ce motif correspond à un texte vide.' }] : [];
    } catch {
      return [{ line: index + 1, message: 'Expression invalide ou non prise en charge.' }];
    }
  });
}

function findRanges(text: string, settings: FilterSettings): [number, number][] {
  const ranges: [number, number][] = [];
  const scan = (source: string, wholeWord: boolean) => {
    const matcher = RE2JS.compile(source, FLAGS).matcher(text);
    let from = 0;
    while (from <= text.length && matcher.find(from)) {
      const start = matcher.start();
      const end = matcher.end();
      // \b ne connaît pas les accents en RE2 : on vérifie les voisins avec Unicode.
      const glued = wholeWord && (/[\p{L}\p{N}_]$/u.test(text.slice(0, start)) || /^[\p{L}\p{N}_]/u.test(text.slice(end)));
      if (end > start && !glued) ranges.push([start, end]);
      from = glued ? start + 1 : Math.max(end, start + 1);
    }
  };
  for (const word of clean(settings.filterWords)) scan(RE2JS.quote(word), true);
  for (const fragment of clean(settings.filterFragments)) scan(RE2JS.quote(fragment), false);
  for (const pattern of clean(settings.filterPatterns)) scan(pattern, false);
  return ranges;
}

export function applyFilter(input: string, settings: FilterSettings): FilterResult {
  const text = input.normalize('NFC');
  const ranges = findRanges(text, settings);
  if (!ranges.length) return { action: 'pass', text };
  if (settings.filterAction !== 'mask') return { action: settings.filterAction, text };
  const units = text.split('');
  for (const [start, end] of ranges) for (let i = start; i < end; i++) if (!/\s/.test(units[i] ?? '')) units[i] = '•';
  return { action: 'mask', text: units.join('') };
}
