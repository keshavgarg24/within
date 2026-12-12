import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { ReactNode } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { shadow, useTheme } from '@/theme';

const glass = isLiquidGlassAvailable();

/** Frosted-glass colours for surfaces that float over the map or content (Android has no system glass). */
export function frosted(dark: boolean) {
  return {
    fill: dark ? 'rgba(30,30,38,0.84)' : 'rgba(255,255,255,0.84)',
    edge: dark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.7)',
    shine: dark ? ['rgba(255,255,255,0.10)', 'rgba(255,255,255,0)'] : ['rgba(255,255,255,0.75)', 'rgba(255,255,255,0)'],
  } as const;
}

/** A soft highlight along the top edge, which is what makes a flat translucent surface read as glass. */
export function Shine({ dark }: { dark: boolean }) {
  return <LinearGradient pointerEvents="none" colors={frosted(dark).shine as unknown as [string, string]} style={[StyleSheet.absoluteFill, { height: '55%' }]} />;
}

/** A floating control: real Liquid Glass on iOS 26+, an elevated solid surface elsewhere. */
export function Glass({ children, style, onPress, label, disabled }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?(): void; label?: string; disabled?: boolean }) {
  const t = useTheme();
  const body = glass ? (
    <GlassView isInteractive={!!onPress} style={[{ alignItems: 'center', justifyContent: 'center' }, style]}>
      {children}
    </GlassView>
  ) : (
    <View style={[{ alignItems: 'center', justifyContent: 'center', backgroundColor: Platform.OS === 'android' ? frosted(t.scheme === 'dark').fill : t.surface, overflow: 'hidden', borderWidth: Platform.OS === 'android' ? StyleSheet.hairlineWidth * 2 : 0, borderColor: frosted(t.scheme === 'dark').edge }, shadow, style]}>
      {Platform.OS === 'android' ? <Shine dark={t.scheme === 'dark'} /> : null}
      {children}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={{ opacity: disabled ? 0.5 : 1 }}>
      {body}
    </Pressable>
  );
}
