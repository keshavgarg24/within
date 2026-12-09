import { View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import Svg, { Circle, Path } from 'react-native-svg';

// Monoline lowercase letters on a grid 18 units tall (x-height starts at y=6). The dots of the two i's are small
// location rings, the one detail that makes the word recognisably Within.
type Glyph = { w: number; paths: string[]; ring?: boolean };
const GLYPHS: Record<string, Glyph> = {
  w: { w: 17, paths: ['M0 6 L4.2 18 L8.5 9 L12.8 18 L17 6'] },
  i: { w: 0, paths: ['M0 6 L0 18'], ring: true },
  t: { w: 7, paths: ['M0 1.5 L0 14.5 Q0 18 3.8 18 L5.2 18', 'M-3 6 L4.4 6'] },
  h: { w: 11, paths: ['M0 0 L0 18', 'M0 11 Q0 6 5.5 6 Q11 6 11 11 L11 18'] },
  n: { w: 11, paths: ['M0 6 L0 18', 'M0 11 Q0 6 5.5 6 Q11 6 11 11 L11 18'] },
};
const WORD = ['w', 'i', 't', 'h', 'i', 'n'];
const PAD = 3;
const VB_H = 24;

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
