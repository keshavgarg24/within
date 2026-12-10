import { Image } from 'expo-image';
import { View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { brandImage, useBrand } from '@/store/brand';
import logo from './logo.json';
import motifs from './motifs.json';

export const [VX, VY, VW, VH] = logo.viewBox as [number, number, number, number];
type Shape = { t: string; cx?: number; cy?: number; r?: number; d?: string; fill: string; o: number; stroke?: string; w?: number };
const BEHIND = ['diwali', 'holi'];
const [MX, MY, MK] = logo.motif as [number, number, number];

/** A festival's small touch, drawn around the logo without moving it. Fills a canvas 1.6 x 3 times the logo's. */
export function FestivalTouch({ season, width }: { season: string; width: number }) {
  const shapes = (motifs as Record<string, Shape[]>)[season];
  if (!shapes) return null;
  const h = (width * VH) / VW;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: -width * 0.3, top: -h, width: width * 1.6, height: h * 3 }}>
      <Svg width={width * 1.6} height={h * 3} viewBox={`${VX - VW * 0.3} ${VY - VH} ${VW * 1.6} ${VH * 3}`}>
        <G transform={`translate(${MX} ${MY}) scale(${MK})`}>
          {shapes.map((s, i) =>
            s.t === 'c' ? <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} opacity={s.o} /> : <Path key={i} d={s.d} fill={s.fill} opacity={s.o} stroke={s.stroke} strokeWidth={s.w} strokeLinecap="round" />,
          )}
        </G>
      </Svg>
    </View>
  );
}

export const isBehind = (season: string) => BEHIND.includes(season);

/**
 * The logo: "with" and a speech bubble holding a map pin (the i) and the n. `height` is roughly the letter size.
 * A logo uploaded in the admin console replaces it.
 */
export function Emblem({ height = 44, color = '#fff', season }: { height?: number; color?: string; season?: string }) {
  const version = useBrand((s) => s.logoVersion);
  const w = height * 4.4;
  const h = (w * VH) / VW;

  if (version > 0) return <Image source={{ uri: brandImage('logo', version) }} style={{ width: w, height: h }} contentFit="contain" cachePolicy="disk" accessibilityLabel="within" />;

  return (
    <View accessible accessibilityRole="image" accessibilityLabel="within" style={{ width: w, height: h }}>
      {season && isBehind(season) ? <FestivalTouch season={season} width={w} /> : null}
      <Svg width={w} height={h} viewBox={`${VX} ${VY} ${VW} ${VH}`}>
        <Path d={logo.word} fill={color} />
        <Path d={logo.mark} fill={color} fillRule="evenodd" />
        <Path d={logo.dots} fill={color} />
      </Svg>
      {season && !isBehind(season) ? <FestivalTouch season={season} width={w} /> : null}
    </View>
  );
}
