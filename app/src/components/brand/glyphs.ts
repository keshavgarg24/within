// Monoline lowercase letters on a grid 18 units tall (x-height starts at y=6). The dots of the two i's are small
// location rings, the one detail that makes the word recognisably Within.
export type Glyph = { w: number; paths: string[]; ring?: boolean };
export const GLYPHS: Record<string, Glyph> = {
  w: { w: 17, paths: ['M0 6 L4.2 18 L8.5 9 L12.8 18 L17 6'] },
  i: { w: 0, paths: ['M0 6 L0 18'], ring: true },
  t: { w: 5.2, paths: ['M0 1.5 L0 14.5 Q0 18 3.8 18 L5.2 18', 'M-3 6 L4.4 6'] },
  h: { w: 11, paths: ['M0 0 L0 18', 'M0 11 Q0 6 5.5 6 Q11 6 11 11 L11 18'] },
  n: { w: 11, paths: ['M0 6 L0 18', 'M0 11 Q0 6 5.5 6 Q11 6 11 11 L11 18'] },
};
export const WORD = ['w', 'i', 't', 'h', 'i', 'n'];
export const PAD = 3.4;
export const VB_H = 24;


/** Letter placements for drawing the whole word as one shape: x offset of each glyph and the total width (grid units). */
export function layout() {
  let x = 0;
  const items = WORD.map((ch) => {
    const g = GLYPHS[ch]!;
    const item = { ch, g, x: x + PAD };
    x += g.w + PAD * 2;
    return item;
  });
  return { items, width: x };
}
