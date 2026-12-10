import Svg, { Defs, LinearGradient, Path, Rect, Stop, Circle } from 'react-native-svg';
import { GLYPHS, layout, VB_H } from './glyphs';

/** The app tile: the emblem (word inside a capsule line, one dot on the line) on the brand rose. Same drawing as the icon file. */
export function LogoMark({ size = 96, color = '#fff', tile = false }: { size?: number; color?: string; tile?: boolean }) {
  const { items, width } = layout();
  const s = 700 / width; // the word spans 700 of the 1024 box
  const x0 = (1024 - width * s) / 2;
  const y0 = 512 - (VB_H * s) / 2 + 3 * s;
  const capW = 840;
  const capH = 330;
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      {tile ? (
        <>
          <Defs>
            <LinearGradient id="tile" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#bd4a72" />
              <Stop offset="1" stopColor="#8f2f50" />
            </LinearGradient>
          </Defs>
          <Rect width="1024" height="1024" rx="230" fill="url(#tile)" />
        </>
      ) : null}
      <Rect x={(1024 - capW) / 2} y={(1024 - capH) / 2} width={capW} height={capH} rx={capH / 2} stroke={color} strokeWidth={9} fill="none" opacity={0.55} />
      <Circle cx={(1024 + capW) / 2 - 150} cy={(1024 + capH) / 2} r={15} fill={color} />
      {items.map((it, k) =>
        GLYPHS[it.ch]!.paths.map((d, j) => (
          <Path key={`${k}-${j}`} d={d} transform={`translate(${x0 + it.x * s} ${y0}) scale(${s})`} stroke={color} strokeWidth={2.7} strokeLinecap="round" strokeLinejoin="round" fill="none" />
        )),
      )}
      {items.map((it, k) => (GLYPHS[it.ch]!.ring ? <Circle key={`r${k}`} cx={x0 + it.x * s} cy={y0 + 1.7 * s} r={2.1 * s} stroke={color} strokeWidth={1.5 * s} fill="none" /> : null))}
    </Svg>
  );
}
