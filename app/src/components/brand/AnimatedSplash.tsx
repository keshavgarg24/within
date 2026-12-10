import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { brandImage, useBrand } from '@/store/brand';
import { useSeason } from '@/store/season';
import { Emblem } from './Emblem';

const MIN_MS = 2800;
const EXIT_MS = 500;

/**
 * The launch screen is all type: the plain word fades in, the dot of the i becomes a ring that is quietly circled,
 * and a short line of text fades up. Colours, line and an optional picture can be changed from the admin console.
 * It waits until the app knows where to go and the animation has finished, then fades out.
 * (The exit is timed from JavaScript: an animation callback would run on the UI thread and must not call into the app.)
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone(): void }) {
  const [minPassed, setMinPassed] = useState(false);
  const exit = useSharedValue(0);
  const season = useSeason((s) => s.active);
  const brandColors = useBrand((s) => s.colors);
  const brandTagline = useBrand((s) => s.tagline);
  const picture = useBrand((s) => s.splashVersion);
  const colors = (season?.colors ?? brandColors ?? ['#b6466c', '#a63d60', '#8a2d4d']) as [string, string, string];

  useEffect(() => {
    const id = setTimeout(() => setMinPassed(true), MIN_MS);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!ready || !minPassed) return;
    exit.value = withTiming(1, { duration: EXIT_MS, easing: Easing.inOut(Easing.cubic) });
    const id = setTimeout(onDone, EXIT_MS + 40);
    return () => clearTimeout(id);
  }, [ready, minPassed]);

  const style = useAnimatedStyle(() => ({ opacity: 1 - exit.value }));

  return (
    <Animated.View style={[StyleSheet.absoluteFill, { zIndex: 100 }, style]} pointerEvents="auto" onLayout={() => SplashScreen.hideAsync().catch(() => {})}>
      <LinearGradient colors={colors} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      {picture > 0 ? <Image source={{ uri: brandImage('splash', picture) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" /> : null}
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View entering={FadeIn.duration(600)}>
          <Emblem height={46} animated delay={200} />
        </Animated.View>
        <Animated.View entering={FadeIn.delay(1500).duration(700)}>
          <Text style={{ marginTop: 18, color: '#ffffff99', fontSize: 12, letterSpacing: 2.4, fontWeight: '500' }}>{(season?.tagline || brandTagline || 'Stay close').toUpperCase()}</Text>
        </Animated.View>
      </View>
    </Animated.View>
  );
}
