import { ReactNode, useEffect } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedProps, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { ScrollView } from 'react-native';
import { shadow, useTheme } from '@/theme';

const AnimatedScroll = Animated.createAnimatedComponent(ScrollView);
const spring = { damping: 26, stiffness: 240, mass: 0.9 };

/**
 * The draggable panel over the map. `snaps` are visible heights as fractions of the screen, smallest first.
 * Drag the handle or header any time; the content scrolls once the sheet is fully open.
 */
export function Sheet({ snaps = [0.18, 0.45, 0.88], initial = 1, header, children, bottomPad = 0, onSnap }: {
  snaps?: number[];
  initial?: number;
  header?: ReactNode;
  children: ReactNode;
  bottomPad?: number;
  onSnap?(height: number): void;
}) {
  const t = useTheme();
  const { height } = useWindowDimensions();
  const tops = snaps.map((s) => height * (1 - s));
  const min = tops[tops.length - 1]!;
  const max = tops[0]!;
  const y = useSharedValue(tops[initial]!);
  const start = useSharedValue(0);
  const full = useSharedValue(initial === snaps.length - 1);

  useEffect(() => {
    onSnap?.(height * snaps[initial]!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pan = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetY([-8, 8])
    .onStart(() => {
      start.value = y.value;
    })
    .onUpdate((e) => {
      y.value = Math.min(max + 30, Math.max(min - 10, start.value + e.translationY));
    })
    .onEnd((e) => {
      const projected = y.value + e.velocityY * 0.12;
      let best = 0;
      tops.forEach((top, i) => {
        if (Math.abs(top - projected) < Math.abs(tops[best]! - projected)) best = i;
      });
      full.value = best === tops.length - 1;
      y.value = withSpring(tops[best]!, spring);
      onSnap?.(height * snaps[best]!);
    });

  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  const scrollProps = useAnimatedProps(() => ({ scrollEnabled: full.value }));

  return (
    <Animated.View style={[{ position: 'absolute', left: 0, right: 0, top: 0, height, backgroundColor: t.bg, borderTopLeftRadius: 36, borderTopRightRadius: 36 }, shadow, style]}>
      <GestureDetector gesture={pan}>
        <View collapsable={false} style={{ paddingTop: 8 }}>
          <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: t.border, marginBottom: 6 }} />
          {header}
        </View>
      </GestureDetector>
      <AnimatedScroll
        animatedProps={scrollProps}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: min + bottomPad + 40, gap: 14 }}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </AnimatedScroll>
    </Animated.View>
  );
}
