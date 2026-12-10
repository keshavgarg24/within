import { Image } from 'expo-image';
import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedProps, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { brandImage, useBrand } from '@/store/brand';
import logo from './logo.json';
import motifs from './motifs.json';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const [VX, VY, VW, VH] = logo.viewBox as [number, number, number, number];
type Shape = { t: string; cx?: number; cy?: number; r?: number; d?: string; fill: string; o: number; stroke?: string; w?: number };
const BEHIND = ['diwali', 'holi'];

function Touch({ season }: { season: string }) {
  const shapes = (motifs as Record<string, Shape[]>)[season] ?? [];
  return (
    <>
      {shapes.map((s, i) =>
        s.t === 'c' ? <Circle key={i} cx={s.cx} cy={s.cy} r={s.r} fill={s.fill} opacity={s.o} /> : <Path key={i} d={s.d} fill={s.fill} opacity={s.o} stroke={s.stroke} strokeWidth={s.w} strokeLinecap="round" />,
      )}
    </>
  );
}

/**
 * The logo: "within", where the i after the h is the straight side of a soft D that rings the n.
 * Animated, it starts as the plain word and the ring then draws itself from the i, round the n, and closes.
 * `season` adds that festival's small touch around the word without moving it. `height` is roughly the letter size.
 * A logo uploaded in the admin console replaces it.
 */
export function Emblem({ height = 44, color = '#fff', animated = false, delay = 0, season }: { height?: number; color?: string; animated?: boolean; delay?: number; season?: string }) {
  const version = useBrand((s) => s.logoVersion);
  const draw = useSharedValue(animated ? 0 : 1);

  useEffect(() => {
    if (animated) draw.value = withDelay(delay, withTiming(1, { duration: 950, easing: Easing.inOut(Easing.cubic) }));
  }, []);

  const ring = useAnimatedProps(() => ({ strokeDashoffset: (logo.dLength - logo.stemLength) * (1 - draw.value) }));
  const h = height * 1.65;
  const w = (h * VW) / VH;

  if (version > 0) return <Image source={{ uri: brandImage('logo', version) }} style={{ width: w, height: h }} contentFit="contain" cachePolicy="disk" accessibilityLabel="within" />;

  const word = (
    <Svg width={w} height={h} viewBox={`${VX} ${VY} ${VW} ${VH}`}>
      {logo.letters.map((l, i) => (
        <G key={i} x={l.x}>
          <Path d={l.d} fill={color} />
        </G>
      ))}
      <AnimatedPath d={logo.d} fill="none" stroke={color} strokeWidth={logo.stroke} strokeLinejoin="round" strokeDasharray={`${logo.dLength} ${logo.dLength}`} animatedProps={ring} />
    </Svg>
  );

  // the festival layer is a larger canvas centred on the word, so the word itself never moves
  const layer = season && (motifs as Record<string, Shape[]>)[season] ? (
    <Animated.View pointerEvents="none" entering={animated ? FadeIn.delay(delay + 500).duration(700) : undefined} style={{ position: 'absolute', left: -w * 0.3, top: -h, width: w * 1.6, height: h * 3 }}>
      <Svg width={w * 1.6} height={h * 3} viewBox={`${VX - VW * 0.3} ${VY - VH} ${VW * 1.6} ${VH * 3}`}>
        <Touch season={season} />
      </Svg>
    </Animated.View>
  ) : null;

  return (
    <View accessible accessibilityRole="image" accessibilityLabel="within">
      {season && BEHIND.includes(season) ? layer : null}
      {word}
      {season && !BEHIND.includes(season) ? layer : null}
    </View>
  );
}
