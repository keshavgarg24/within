import { Image } from 'expo-image';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import { brandImage, useBrand } from '@/store/brand';

/**
 * The logo: the plain word "within". The dot of the i after the h is a small ring with a faint orbit and one tiny
 * point on it. Animated, it starts as ordinary text; then that dot turns into the ring and the point begins to
 * drift round, slowly. If the team has uploaded a different logo in the admin console, that image is shown instead.
 */
export function Emblem({ height = 48, color = '#fff', animated = false, delay = 0 }: { height?: number; color?: string; animated?: boolean; delay?: number }) {
  const version = useBrand((s) => s.logoVersion);
  const emerge = useSharedValue(animated ? 0 : 1);
  const turn = useSharedValue(0);

  useEffect(() => {
    if (animated) emerge.value = withDelay(delay + 900, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));
    turn.value = withDelay(delay, withRepeat(withTiming(1, { duration: 7000, easing: Easing.linear }), -1, false));
  }, []);

  const plain = useAnimatedStyle(() => ({ opacity: 1 - emerge.value, transform: [{ scale: 1 - emerge.value * 0.4 }] }));
  const ring = useAnimatedStyle(() => ({ opacity: emerge.value, transform: [{ scale: 0.4 + emerge.value * 0.6 }] }));
  const orbit = useAnimatedStyle(() => ({ opacity: emerge.value, transform: [{ rotate: `${turn.value * 360 - 40}deg` }] }));

  if (version > 0) {
    return <Image source={{ uri: brandImage('logo', version) }} style={{ width: height * 4.2, height: height * 1.5 }} contentFit="contain" cachePolicy="disk" accessibilityLabel="within" />;
  }

  const size = height;
  const text = { color, fontSize: size, lineHeight: size * 1.25, fontWeight: '700' as const, letterSpacing: -size * 0.018, includeFontPadding: false };
  const dot = size * 0.166; // diameter of the ring
  const wide = size * 0.4; // diameter of the orbit
  const centreY = size * 0.315; // where the dot of an i sits inside the line box
  const around = (d: number) => ({ position: 'absolute' as const, width: d, height: d, borderRadius: d / 2, left: '50%' as const, marginLeft: -d / 2, top: centreY - d / 2 });

  return (
    <View style={{ flexDirection: 'row', paddingHorizontal: wide / 2 }} accessible accessibilityRole="image" accessibilityLabel="within">
      <Text style={text} allowFontScaling={false}>with</Text>
      <View>
        <Text style={text} allowFontScaling={false}>{'ı'}</Text>
        <Animated.View style={[around(size * 0.14), { backgroundColor: color }, plain]} />
        <Animated.View style={[around(dot), { borderWidth: size * 0.036, borderColor: color }, ring]} />
        <Animated.View style={[around(wide), orbit]}>
          <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: wide / 2, borderWidth: Math.max(0.7, size * 0.012), borderColor: color, opacity: 0.32 }} />
          <View style={{ position: 'absolute', width: size * 0.052, height: size * 0.052, borderRadius: size * 0.026, backgroundColor: color, left: wide / 2 - size * 0.026, top: -size * 0.02 }} />
        </Animated.View>
      </View>
      <Text style={text} allowFontScaling={false}>n</Text>
    </View>
  );
}
