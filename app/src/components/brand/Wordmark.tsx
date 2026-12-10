import { View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

import { GLYPHS, PAD, VB_H, WORD } from './glyphs';

/** The word "within". `height` is the full glyph box; `animated` makes the letters rise in one after another. */
export function Wordmark({ height = 48, color = '#fff', animated = false, delay = 0 }: { height?: number; color?: string; animated?: boolean; delay?: number }) {
  const scale = height / VB_H;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end' }} accessible accessibilityLabel="within">
      {WORD.map((ch, i) => {
        const g = GLYPHS[ch]!;
        const vbW = g.w + PAD * 2;
        const letter = (
          <Svg width={vbW * scale} height={height} viewBox={`${-PAD} ${-PAD} ${vbW} ${VB_H}`}>
            {g.paths.map((d, k) => (
              <Path key={k} d={d} stroke={color} strokeWidth={2.7} strokeLinecap="round" strokeLinejoin="round" fill="none" />
            ))}
            {g.ring ? <Circle cx={0} cy={1.7} r={2.1} stroke={color} strokeWidth={1.5} fill="none" /> : null}
          </Svg>
        );
        return animated ? (
          <Animated.View key={i} entering={FadeInDown.delay(delay + i * 90).duration(560).springify().damping(16)}>
            {letter}
          </Animated.View>
        ) : (
          <View key={i}>{letter}</View>
        );
      })}
    </View>
  );
}
