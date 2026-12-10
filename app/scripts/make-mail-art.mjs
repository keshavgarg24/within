// Draws the header banners used at the top of Within's emails (PNG, 2x). Run: node --experimental-strip-types scripts/make-mail-art.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GLYPHS, layout, VB_H } from '../src/components/brand/glyphs.ts';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'server', 'internal', 'api', 'web', 'mail');
mkdirSync(out, { recursive: true });
const W = 1200, H = 320;

function word(cx, cy, width, color) {
  const { items, width: total } = layout();
  const s = width / total, x0 = cx - width / 2, y0 = cy - (VB_H * s) / 2 + 3 * s;
  let g = '';
  for (const it of items) {
    for (const d of GLYPHS[it.ch].paths) g += `<path d="${d}" transform="translate(${x0 + it.x * s} ${y0}) scale(${s})" stroke="${color}" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
    if (GLYPHS[it.ch].ring) g += `<circle cx="${x0 + it.x * s}" cy="${y0 + 1.7 * s}" r="${2.1 * s}" stroke="${color}" stroke-width="${1.5 * s}" fill="none"/>`;
  }
  const capW = width + 150, capH = 112;
  g += `<rect x="${cx - capW / 2}" y="${cy - capH / 2 + 4}" width="${capW}" height="${capH}" rx="${capH / 2}" stroke="${color}" stroke-width="3" fill="none" opacity="0.55"/>`;
  g += `<circle cx="${cx + capW / 2 - 52}" cy="${cy + capH / 2 + 4}" r="6" fill="${color}"/>`;
  return g;
}

// Quiet decoration: offset capsule outlines, the same shape as the logo's line.
function lines(color, n = 5) {
  let g = '';
  for (let i = 0; i < n; i++) {
    const w = 360 + i * 190, h = 90 + i * 46;
    g += `<rect x="${W - 140 - w * 0.6 + i * 30}" y="${H / 2 - h / 2 + 20 - i * 6}" width="${w}" height="${h}" rx="${h / 2}" stroke="${color}" stroke-width="2" fill="none" opacity="${0.18 - i * 0.025}"/>`;
  }
  return g;
}

const variants = {
  account: ['#c24a72', '#8f2f50'],
  safety: ['#8f2f50', '#4a1630'],
  invite: ['#cc5a82', '#a63d60'],
  digest: ['#7d2848', '#3b1226'],
};
for (const [name, [a, b]] of Object.entries(variants)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#g)"/>${lines('#ffffff')}${word(W / 2 - 170, H / 2, 470, '#ffffff')}</svg>`;
  const f = join(out, `header-${name}.svg`);
  writeFileSync(f, svg);
  execFileSync('rsvg-convert', ['-w', String(W), '-h', String(H), f, '-o', join(out, `header-${name}.png`)]);
  execFileSync('rm', [f]);
}
