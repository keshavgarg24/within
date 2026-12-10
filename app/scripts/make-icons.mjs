// Regenerates app icon, adaptive icon, splash mark, notification icon and favicon from the same drawing as <LogoMark>.
// Needs rsvg-convert (brew install librsvg). Run: node --experimental-strip-types scripts/make-icons.mjs [rose|#hex ...]
import { execFileSync } from 'node:child_process';
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLYPHS, layout, VB_H } from '../src/components/brand/glyphs.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'assets');

function emblem(color) {
  const { items, width } = layout();
  const s = 700 / width, x0 = (1024 - width * s) / 2, y0 = 512 - (VB_H * s) / 2 + 3 * s;
  const capW = 840, capH = 330;
  let g = `<rect x="${(1024 - capW) / 2}" y="${(1024 - capH) / 2}" width="${capW}" height="${capH}" rx="${capH / 2}" stroke="${color}" stroke-width="9" fill="none" opacity="0.55"/>`;
  g += `<circle cx="${(1024 + capW) / 2 - 150}" cy="${(1024 + capH) / 2}" r="15" fill="${color}"/>`;
  for (const it of items) {
    for (const d of GLYPHS[it.ch].paths) g += `<path d="${d}" transform="translate(${x0 + it.x * s} ${y0}) scale(${s})" stroke="${color}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
    if (GLYPHS[it.ch].ring) g += `<circle cx="${x0 + it.x * s}" cy="${y0 + 1.7 * s}" r="${2.1 * s}" stroke="${color}" stroke-width="${1.5 * s}" fill="none"/>`;
  }
  return g;
}

function render(name, svg, size) {
  const file = join(out, `${name}.svg`);
  writeFileSync(file, svg);
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), file, '-o', join(out, `${name}.png`)]);
}
const wrap = (inner, defs = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${defs}${inner}</svg>`;

/** Writes the icon set. `top`/`bottom` are the tile gradient colours, `dir` where to put the files (festival icons use a subfolder). */
export function build({ top = '#bd4a72', bottom = '#8f2f50', dir = out, prefix = '' } = {}) {
  mkdirSync(dir, { recursive: true });
  const defs = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>`;
  const w = (n, svg, size) => {
    const f = join(dir, `${prefix}${n}.svg`);
    writeFileSync(f, svg);
    execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), f, '-o', join(dir, `${prefix}${n}.png`)]);
    if (prefix) unlinkSync(f);
  };
  w('icon', wrap(`<rect width="1024" height="1024" fill="url(#g)"/>${emblem('#ffffff')}`, defs), 1024);
  if (!prefix) {
    w('adaptive-icon', wrap(`<g transform="translate(512 512) scale(0.74) translate(-512 -512)">${emblem('#ffffff')}</g>`), 1024);
    w('splash-icon', wrap(emblem('#ffffff')), 1024);
    w('notification-icon', wrap(emblem('#ffffff')), 96);
    w('favicon', wrap(`<rect width="1024" height="1024" fill="url(#g)"/>${emblem('#ffffff')}`, defs), 48);
  }
}

export const ICONS = {
  default: ['#bd4a72', '#8f2f50'],
  new_year: ['#3b3f9a', '#1a1c52'],
  republic: ['#e6862f', '#1c7a4a'],
  holi: ['#d6458a', '#7a3fb8'],
  independence: ['#e6862f', '#1c7a4a'],
  diwali: ['#d98a1b', '#6b2410'],
  christmas: ['#b53a3f', '#1f5a3b'],
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  build();
  for (const [name, [top, bottom]] of Object.entries(ICONS)) if (name !== 'default') build({ top, bottom, dir: join(out, 'icons'), prefix: name + '-' });
}
void render;
