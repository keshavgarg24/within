import { Image } from 'expo-image';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { brandImage, useBrand } from '@/store/brand';
import { useSeason } from '@/store/season';
import { SPLASH } from '@/theme';
import { FestivalTouch, isBehind, VH, VW, VX, VY } from './Emblem';
import logo from './logo.json';

// "within" fades in and settles, "in" flips over into the pin-and-bubble mark while the word glides to stay centred,
// then the screen fades into the app. Opacity and transforms only, on the native driver, so it stays smooth while
// the app is still starting.
// About one second in all: the word settles, "in" turns into the mark, and the app is there.
const FADE_IN = 160;
const HOLD_WORD = 90;
const FLIP = 340;
const HOLD_LOGO = 220;
const FADE_OUT = 190;

/**
 * The only launch screen. The system's own launch screen is the same flat colour with nothing on it, so there is no
 * jump. The festival touch, and a logo, picture, colour or line set in the admin console, are honoured.
 */
export function AnimatedSplash({ ready, onDone }: { ready: boolean; onDone(): void }) {
  const { width: screen } = useWindowDimensions();
  const width = Math.min(screen * 0.62, 340);
  const height = (width * VH) / VW;
  const season = useSeason((s) => s.active);
  const colors = useBrand((s) => s.colors);
  const tagline = useBrand((s) => s.tagline);
  const picture = useBrand((s) => s.splashVersion);
  const uploaded = useBrand((s) => s.logoVersion);
  const line = season?.greeting || tagline;
  const touch = season?.icon;

  const appear = useRef(new Animated.Value(0)).current;
  const flip = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const [played, setPlayed] = useState(false);

  useEffect(() => {
    const intro = Animated.sequence([
      Animated.timing(appear, { toValue: 1, duration: FADE_IN, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(HOLD_WORD),
      Animated.timing(flip, { toValue: 1, duration: FLIP, easing: Easing.inOut(Easing.cubic), useNativeDriver: true }),
      Animated.delay(HOLD_LOGO),
    ]);
    intro.start(({ finished }) => finished && setPlayed(true));
    return () => intro.stop();
  }, []);

  // leave once the animation has played and the app has something to show
  useEffect(() => {
    if (!played || !ready) return;
    Animated.timing(exit, { toValue: 1, duration: FADE_OUT, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => onDone());
  }, [played, ready]);

  const step = (output: number[]) => flip.interpolate({ inputRange: [0, 0.499, 0.5, 1], outputRange: output });
  const turn = (output: string[]) => [{ perspective: 900 }, { rotateX: flip.interpolate({ inputRange: [0, 0.5, 1], outputRange: output }) }];
  // plain "in" is narrower than the bubble: start shifted right by half the difference and glide to centre
  const glide = flip.interpolate({ inputRange: [0, 1], outputRange: [((VX + VW - 3 - logo.inWidth) / 2) * (width / VW), 0] });

  const layer = (children: React.ReactNode) => (
    <Svg width={width} height={height} viewBox={`${VX} ${VY} ${VW} ${VH}`}>
      {children}
    </Svg>
  );

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, { zIndex: 100, backgroundColor: colors?.[0] ?? SPLASH, opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
      onLayout={() => SplashScreen.hideAsync().catch(() => {})}
    >
      <StatusBar style="light" />
      {picture > 0 ? <Image source={{ uri: brandImage('splash', picture) }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="disk" /> : null}
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }} accessible accessibilityLabel="within">
        <Animated.View style={{ width, height, opacity: appear, transform: [{ scale: appear.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }] }}>
          {touch && isBehind(touch) ? <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip }]}><FestivalTouch season={touch} width={width} /></Animated.View> : null}
          {uploaded > 0 ? (
            <Image source={{ uri: brandImage('logo', uploaded) }} style={{ width, height }} contentFit="contain" cachePolicy="disk" />
          ) : (
            <Animated.View style={{ width, height, transform: [{ translateX: glide }] }}>
              {layer(<Path d={logo.word} fill="#fff" />)}
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: step([1, 1, 0, 0]), transform: turn(['0deg', '90deg', '90deg']) }]}>
                {layer(<Path d={logo.in} fill="#fff" />)}
              </Animated.View>
              <Animated.View style={[StyleSheet.absoluteFill, { opacity: step([0, 0, 1, 1]), transform: turn(['-90deg', '-90deg', '0deg']) }]}>
                {layer(
                  <>
                    <Path d={logo.mark} fill="#fff" fillRule="evenodd" />
                    <Path d={logo.dots} fill="#fff" />
                  </>,
                )}
              </Animated.View>
            </Animated.View>
          )}
          {touch && !isBehind(touch) ? <Animated.View style={[StyleSheet.absoluteFill, { opacity: flip }]}><FestivalTouch season={touch} width={width} /></Animated.View> : null}
        </Animated.View>
        <View style={{ height: 40, marginTop: 10, justifyContent: 'center' }}>
          {line ? <Animated.Text style={{ color: '#ffffffb8', fontSize: 14, letterSpacing: 0.4, opacity: flip }}>{line}</Animated.Text> : null}
        </View>
      </View>
    </Animated.View>
  );
}
