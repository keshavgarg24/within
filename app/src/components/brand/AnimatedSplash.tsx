import { LinearGradient } from 'expo-linear-gradient';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, interpolate, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming } from 'react-native-reanimated';
import { LogoMark } from './LogoMark';
import { Wordmark } from './Wordmark';

const MIN_MS = 2000;
const EXIT_MS = 520;

function Ripple({ index }: { index: number }) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(index * 650, withRepeat(withTiming(1, { duration: 2600, easing: Easing.out(Easing.quad) }), -1, false));
  }, []);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.value, [0, 0.15, 1], [0, 0.35, 0]),
    transform: [{ scale: interpolate(t.value, [0, 1], [0.7, 3.4]) }],
  }));
  return <Animated.View pointerEvents="none" style={[{ position: 'absolute', width: 150, height: 150, borderRadius: 75, borderWidth: 2, borderColor: '#fff' }, style]} />;
}

/**
 * The launch animation: the mark pulses out ripples while "within" writes itself in. It stays until the app has
 * decided where to go (`ready`) and the animation has had its moment, then fades and lifts away.
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone(): void }) {
  const [minPassed, setMinPassed] = useState(false);
  const exit = useSharedValue(0);

  useEffect(() => {
    const id = setTimeout(() => setMinPassed(true), MIN_MS);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!ready || !minPassed) return;
    exit.value = withTiming(1, { duration: EXIT_MS, easing: Easing.inOut(Easing.cubic) }, (done) => {
      if (done) onDone();
    });
  }, [ready, minPassed]);

  const style = useAnimatedStyle(() => ({ opacity: 1 - exit.value, transform: [{ scale: 1 + exit.value * 0.06 }] }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 100 }, style]} pointerEvents="auto" onLayout={() => SplashScreen.hideAsync().catch(() => {})}>
      <LinearGradient colors={['#c24a72', '#a63d60', '#7d2848']} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
          {[0, 1, 2].map((i) => (
            <Ripple key={i} index={i} />
          ))}
          <LogoMark size={150} />
        </View>
        <View style={{ marginTop: 34 }}>
          <Wordmark height={56} animated delay={500} />
        </View>
        <Animated.View entering={FadeIn.delay(1300).duration(700)}>
          <Text style={{ marginTop: 18, color: '#ffffffcc', fontSize: 15, letterSpacing: 0.6, fontWeight: '500' }}>Stay close, always.</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
