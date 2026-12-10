import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { brandImage, useBrand } from '@/store/brand';
import { useSeason } from '@/store/season';
import { SPLASH } from '@/theme';
import { Emblem } from './Emblem';

const DRAW_AT = 450;
const MIN_MS = 1900;
const EXIT_MS = 380;

/**
 * The only launch screen. The system's own launch screen is the same flat colour with nothing on it, so there is no
 * jump: the word appears, the ring draws round the n, and the screen fades into the app.
 * (The exit is timed from JavaScript: an animation callback would run on the UI thread and must not call into the app.)
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone(): void }) {
  const [minPassed, setMinPassed] = useState(false);
  const exit = useSharedValue(0);
  const season = useSeason((s) => s.active);
  const brandColors = useBrand((s) => s.colors);
  const tagline = useBrand((s) => s.tagline);
  const picture = useBrand((s) => s.splashVersion);
  const background = brandColors?.[0] ?? SPLASH; // festivals keep the colours and only add a small touch
  const line = season?.greeting || tagline;

  useEffect(() => {
    const id = setTimeout(() => setMinPassed(true), MIN_MS);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!ready || !minPassed) return;
    exit.value = withTiming(1, { duration: EXIT_MS, easing: Easing.out(Easing.quad) });
    const id = setTimeout(onDone, EXIT_MS + 30);
    return () => clearTimeout(id);
  }, [ready, minPassed]);

  const style = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 100, backgroundColor: background }, style]} onLayout={() => SplashScreen.hideAsync().catch(() => {})}>
      <StatusBar style="light" />
      {picture > 0 ? <Image source={{ uri: brandImage('splash', picture) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" /> : null}
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View entering={FadeIn.duration(320)}>
          <Emblem height={46} animated delay={DRAW_AT} season={season?.icon} />
        </Animated.View>
        <View style={{ height: 40, justifyContent: 'center' }}>
          {line ? (
            <Animated.Text entering={FadeIn.delay(900).duration(500)} style={{ color: '#ffffffb8', fontSize: 14, letterSpacing: 0.4 }}>
              {line}
            </Animated.Text>
          ) : null}
        </View>
      </View>
    </Animated.View>
  );
}
