import { View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { Wordmark } from './Wordmark';

/**
 * The Within emblem: the word set inside a thin capsule line, with one small dot resting on the line (a place
 * "within" a boundary). Quiet on purpose. `animated` writes the letters in, then draws the capsule around them.
 */
export function Emblem({ height = 48, color = '#fff', animated = false, delay = 0 }: { height?: number; color?: string; animated?: boolean; delay?: number }) {
  const padX = height * 0.55;
  const padY = height * 0.42;
  const dot = Math.max(4, height * 0.1);
  const capsule = (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, borderRadius: 999, borderWidth: Math.max(1, height * 0.028), borderColor: color, opacity: 0.55 }}
    />
  );
  const dotView = <View pointerEvents="none" style={{ position: 'absolute', right: height * 0.34, bottom: -dot / 2, width: dot, height: dot, borderRadius: dot / 2, backgroundColor: color }} />;
  return (
    <View style={{ paddingHorizontal: padX, paddingVertical: padY }} accessible accessibilityLabel="within">
      <Wordmark height={height} color={color} animated={animated} delay={delay} />
      {animated ? (
        <>
          <Animated.View pointerEvents="none" entering={ZoomIn.delay(delay + 700).duration(700)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
            {capsule}
          </Animated.View>
          <Animated.View pointerEvents="none" entering={FadeIn.delay(delay + 1300).duration(500)} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}>
            {dotView}
          </Animated.View>
        </>
      ) : (
        <>
          {capsule}
          {dotView}
        </>
      )}
    </View>
  );
}
