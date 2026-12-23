// Dessine les icônes de Murmure : une tuile de charbon, des flammes bleues, un symbole.
//   node tools/icons.mjs   puis conversion en PNG (voir README)
import { mkdirSync, writeFileSync } from 'node:fs';

// Une flamme, dessinée pour Murmure : le corps, puis son cœur presque blanc.
const FLAME = 'M66 22c4 16 26 26 26 50 0 18-13 30-29 30S34 90 34 73c0-12 7-19 12-27 2 7 5 10 9 11 0-14 3-26 11-35z';
const CORE = 'M65 60c2 8 11 12 11 23 0 8-5 13-12 13s-13-5-13-12c0-6 4-9 6-13 1 3 3 4 4 5 0-6 1-11 4-16z';
const line = (d) => `<path d="${d}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
const dot = (x, y, r = 7) => `<circle class="d" cx="${x}" cy="${y}" r="${r}"/>`;
const ring = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none"/>`;

export const ICONS = {
  confess: [`<path d="${FLAME}" fill="url(#f)"/><path d="${CORE}" fill="#eafaff"/>`],
  reply: [dot(38, 64, 9) + line('M56 46a26 26 0 0 1 0 36M74 34a44 44 0 0 1 0 60')],
  poll: [line('M38 88V66M64 88V38M90 74V54')],
  home: [line('M32 62l32-28 32 28M42 58v34h44V58')],
  publish: [line('M36 92l6-22 38-38 16 16-38 38zM70 42l16 16')],
  protect: [line('M64 30l30 11v20c0 18-12 28-30 35-18-7-30-17-30-35V41z')],
  roles: [ring(52, 48, 14) + line('M28 92c2-18 12-24 24-24s20 5 23 16M82 36a14 14 0 0 1 2 26')],
  logs: [dot(36, 42) + dot(36, 64) + dot(36, 86) + line('M54 42h40M54 64h40M54 86h16')],
  webhook: [line('M56 72l18-18M50 58l-10 10a14 14 0 0 0 20 20l10-10M60 48l10-10a14 14 0 0 1 20 20L80 68')],
  style: [line('M92 32L60 68M48 72c-10 0-8 16-20 18 14 8 34 2 32-10-1-5-6-8-12-8z')],
  look: [line('M26 62c10-16 23-24 38-24s28 8 38 24c-10 16-23 24-38 24s-28-8-38-24z') + dot(64, 62, 10)],
  blocks: [ring(62, 62, 31) + line('M41 41l42 42')],
  tickets: [line('M30 40h68v48H30zM30 42l34 26 34-26')],
  data: [line('M32 34v56h42M46 74l14-18 12 10 22-28')],
  developer: [line('M46 42L26 62l20 20M80 42l20 20M70 36L56 90')],
  world: [ring(62, 62, 32) + line('M30 62h64M62 30c-16 18-16 46 0 64M62 30c16 18 16 46 0 64')],
  yes: [line('M34 64l20 20 38-42')],
  no: [line('M42 42l42 42M84 42L42 84')],
  warn: [line('M62 32v36') + dot(62, 88, 8)],
  hidden: [line('M82 74A34 34 0 1 1 56 32a27 27 0 0 0 26 42z')],
};

const DEFS = '<defs><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1673ff"/><stop offset=".55" stop-color="#2fb4ff"/><stop offset="1" stop-color="#a6ecff"/></linearGradient><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="30" x2="0" y2="100"><stop offset="0" stop-color="#4fc0ff"/><stop offset="1" stop-color="#e2f8ff"/></linearGradient><radialGradient id="e" cx=".5" cy="1" r=".85"><stop offset="0" stop-color="#1466e0"/><stop offset=".55" stop-color="#0a2a63"/><stop offset="1" stop-color="#050b18"/></radialGradient></defs>';
// Tuile de charbon : des flammes montent du bas, derrière le symbole.
const TILE = '<clipPath id="c"><rect x="6" y="6" width="116" height="116" rx="26"/></clipPath><rect x="6" y="6" width="116" height="116" rx="26" fill="url(#e)"/><path clip-path="url(#c)" opacity=".55" d="M0 128V92c8 4 11 0 12-12 9 7 12 15 14 24 7-5 10-12 9-24 12 9 17 19 18 30 6-3 10-8 11-16 8 6 12 12 14 18 8-6 12-16 10-32 11 9 15 20 16 32 6-4 9-10 9-19 8 6 12 12 15 20v15z" fill="url(#f)"/><rect x="6" y="6" width="116" height="116" rx="26" fill="none" stroke="#2b9dff" stroke-width="5"/>';

export function svg(name) {
  const [glyph] = ICONS[name];
  const paint = (width, color, opacity) => `<g stroke="${color}" stroke-width="${width}" opacity="${opacity}">${glyph.replaceAll('class="d"', `fill="${color}" stroke="none"`)}</g>`;
  const drawing = name === 'confess' ? glyph : paint(20, '#1c86ff', 0.35) + paint(11, 'url(#g)', 1);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${DEFS}${TILE}<g transform="translate(2 1)">${drawing}</g></svg>`;
}
/** Foyer de l'accueil : trois rangs de flammes, du plus sombre au plus clair. */
const HEARTH = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260"><defs><linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1a7dff"/><stop offset="1" stop-color="#0d3f8f" stop-opacity="0"/></linearGradient><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2ba8ff"/><stop offset="1" stop-color="#1a7dff" stop-opacity="0"/></linearGradient><linearGradient id="d" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9f6ff"/><stop offset="1" stop-color="#2ba8ff" stop-opacity="0"/></linearGradient></defs>
<path fill="url(#a)" opacity=".8" d="M20 260C6 214 40 190 34 142c30 20 38 46 40 70 22-34 14-78 40-118 4 40 26 56 30 92 22-50 4-106 52-182-4 62 44 92 42 160 20-20 26-48 20-80 34 28 44 62 42 98 16-14 20-34 18-56 30 30 40 62 62 134z"/>
<path fill="url(#b)" opacity=".85" d="M62 260c-10-34 14-50 12-82 22 16 28 34 30 52 18-26 12-58 34-90 2 32 22 44 24 74 18-36 6-78 38-128 0 48 34 68 34 118 16-16 20-36 18-58 26 24 34 46 34 72 12-8 16-22 16-36 18 20 24 42 34 78z"/>
<path fill="url(#d)" opacity=".8" d="M126 260c-8-26 12-38 12-62 16 12 20 26 22 40 14-26 8-56 34-88 0 34 24 46 26 80 10-10 14-24 12-38 18 16 24 40 28 68z"/></svg>`;
/** Flamme seule, pour l'avatar. */
const flame = (background) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${background ? '-6 -2 140 140' : '30 16 66 90'}">${DEFS}${background ? '<rect x="-6" y="-2" width="140" height="140" fill="url(#e)"/><g transform="translate(1 6)">' : '<g>'}<path d="${FLAME}" fill="url(#f)"/><path d="${CORE}" fill="#eafaff"/></g></svg>`;
mkdirSync('public/icons', { recursive: true });
for (const name of Object.keys(ICONS)) writeFileSync(`public/icons/${name}.svg`, svg(name));
writeFileSync('public/favicon.svg', svg('confess'));
writeFileSync('public/flame.svg', HEARTH);
writeFileSync('public/avatar.svg', flame(true));
console.log(Object.keys(ICONS).length, 'icônes');
