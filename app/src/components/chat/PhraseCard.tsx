import { useEffect, useMemo } from 'react';
import { Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withSequence, withSpring, withTiming } from 'react-native-reanimated';
import { useTheme, z } from '@/theme';

/** One emoji that rises and fades, for the burst around a fresh greeting. */
function Floater({ emoji, delay, dx, size }: { emoji: string; delay: number; dx: number; size: number }) {
  const p = useSharedValue(0);
  useEffect(() => {
    p.value = withDelay(delay, withTiming(1, { duration: 1500, easing: Easing.out(Easing.cubic) }));
  }, []);
  const style = useAnimatedStyle(() => ({
    opacity: p.value < 0.15 ? p.value / 0.15 : 1 - Math.max(0, (p.value - 0.55) / 0.45),
    transform: [{ translateY: -p.value * 120 }, { translateX: dx * p.value }, { scale: 0.5 + p.value * 0.7 }],
  }));
  return <Animated.Text pointerEvents="none" style={[{ position: 'absolute', bottom: 40, fontSize: size }, style]}>{emoji}</Animated.Text>;
}

/**
 * A greeting such as "love ya" or "good morning" shown as one big emoji instead of a plain bubble. It pops in on a spring,
 * then breathes gently; a message that has just arrived also sends a few small copies floating up.
 */
export function PhraseCard({ emoji, text, mine, fresh }: { emoji: string; text: string; mine: boolean; fresh: boolean }) {
  const t = useTheme();
  const pop = useSharedValue(fresh ? 0.2 : 1);
  const breathe = useSharedValue(0);
  useEffect(() => {
    pop.value = withSpring(1, { damping: 7, stiffness: 160, mass: 0.8 });
    breathe.value = withDelay(500, withRepeat(withSequence(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.sin) }), withTiming(0, { duration: 1400, easing: Easing.inOut(Easing.sin) })), 3, false));
  }, []);
  const big = useAnimatedStyle(() => ({ transform: [{ scale: pop.value * (1 + breathe.value * 0.06) }, { rotate: `${(breathe.value - 0.5) * 6}deg` }] }));
  const spread = useMemo(() => [-46, -20, 8, 34, 52].map((dx, i) => ({ dx, delay: i * 110, size: 18 + ((i * 7) % 12) })), []);
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', minWidth: z(150), paddingHorizontal: 22, paddingTop: 14, paddingBottom: 12, borderRadius: 30, backgroundColor: mine ? t.accent + '24' : t.accent + '14', borderWidth: 1, borderColor: t.accent + '30', overflow: 'visible' }}>
      {fresh ? spread.map((s, i) => <Floater key={i} emoji={emoji} {...s} />) : null}
      <Animated.Text allowFontScaling={false} style={[{ fontSize: z(84), lineHeight: z(100) }, big]}>{emoji}</Animated.Text>
      <Text style={{ color: t.text, fontSize: z(15), fontWeight: '800', letterSpacing: 0.3, marginTop: 2 }}>{text}</Text>
    </View>
  );
}
