import { LinearGradient } from 'expo-linear-gradient';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedProps, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import Svg, { Circle, G, Path } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// Three "journeys" across a 100 x 100 map, and a few resting places. Purely decorative.
const ROUTES: [number, number][][] = [
  [[-5, 78], [18, 70], [30, 54], [52, 50], [70, 34], [105, 24]],
  [[105, 70], [82, 66], [66, 78], [44, 82], [24, 96], [8, 108]],
  [[10, -5], [24, 14], [44, 20], [48, 38], [60, 56], [78, 62]],
];
const PLACES: [number, number][] = [[30, 54], [70, 34], [66, 78], [48, 38], [18, 70]];
const STREETS = ['M-5 40 L105 60', 'M-5 10 L105 30', 'M20 -5 L40 105', 'M60 -5 L80 105', 'M-5 90 L105 84', 'M90 -5 L70 105'];

function Mover({ route, delay, duration }: { route: [number, number][]; delay: number; duration: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withRepeat(withTiming(1, { duration, easing: Easing.inOut(Easing.quad) }), -1, false);
    // a negative start offset keeps the three movers out of step
    const id = setTimeout(() => {}, delay);
    return () => clearTimeout(id);
  }, []);
  const input = route.map((_, i) => i / (route.length - 1));
  const props = useAnimatedProps(() => ({
    cx: interpolate(t.value, input, route.map((p) => p[0])),
    cy: interpolate(t.value, input, route.map((p) => p[1])),
  }));
  const halo = useAnimatedProps(() => ({
    cx: interpolate(t.value, input, route.map((p) => p[0])),
    cy: interpolate(t.value, input, route.map((p) => p[1])),
    r: interpolate(Math.sin(t.value * Math.PI * 6), [-1, 1], [2.6, 4.2]),
  }));
  return (
    <>
      <AnimatedCircle animatedProps={halo} fill="#ffffff" opacity={0.22} />
      <AnimatedCircle animatedProps={props} r={1.5} fill="#fff" />
    </>
  );
}

function Pulse({ x, y, delay }: { x: number; y: number; delay: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    const id = setTimeout(() => {
      t.value = withRepeat(withTiming(1, { duration: 3200, easing: Easing.out(Easing.quad) }), -1, false);
    }, delay);
    return () => clearTimeout(id);
  }, []);
  const props = useAnimatedProps(() => ({ r: interpolate(t.value, [0, 1], [1.2, 9]), opacity: interpolate(t.value, [0, 0.2, 1], [0, 0.5, 0]) }));
  return (
    <G>
      <AnimatedCircle cx={x} cy={y} animatedProps={props} stroke="#fff" strokeWidth={0.5} fill="none" />
      <Circle cx={x} cy={y} r={1.1} fill="#fff" opacity={0.85} />
    </G>
  );
}

/** A slow, living map behind the sign-in screens: people drifting along routes and places that pulse. */
export function LiveBackdrop() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={['#2a0e1a', '#6a2140', '#a63d60']} start={{ x: 0.2, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill} />
      <Svg width="100%" height="100%" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice">
        {STREETS.map((d, i) => (
          <Path key={i} d={d} stroke="#fff" strokeOpacity={0.07} strokeWidth={0.7} fill="none" />
        ))}
        {ROUTES.map((r, i) => (
          <Path key={i} d={'M' + r.map((p) => p.join(' ')).join(' L')} stroke="#fff" strokeOpacity={0.2} strokeWidth={0.6} strokeLinecap="round" strokeLinejoin="round" fill="none" strokeDasharray="1.6 1.8" />
        ))}
        {PLACES.map((p, i) => (
          <Pulse key={i} x={p[0]} y={p[1]} delay={i * 650} />
        ))}
        {ROUTES.map((r, i) => (
          <Mover key={i} route={r} delay={i * 900} duration={11000 + i * 3500} />
        ))}
      </Svg>
      <LinearGradient colors={['#00000000', '#00000055']} style={StyleSheet.absoluteFill} />
    </View>
  );
}
