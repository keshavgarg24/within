import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { ReactNode } from 'react';
import { Pressable, StyleProp, View, ViewStyle } from 'react-native';
import { shadow, useTheme } from '@/theme';

const glass = isLiquidGlassAvailable();

/** A floating control: real Liquid Glass on iOS 26+, an elevated solid surface elsewhere. */
export function Glass({ children, style, onPress, label, disabled }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?(): void; label?: string; disabled?: boolean }) {
  const t = useTheme();
  const body = glass ? (
    <GlassView isInteractive={!!onPress} style={[{ alignItems: 'center', justifyContent: 'center' }, style]}>
      {children}
    </GlassView>
  ) : (
    <View style={[{ alignItems: 'center', justifyContent: 'center', backgroundColor: t.surface }, shadow, style]}>{children}</View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={{ opacity: disabled ? 0.5 : 1 }}>
      {body}
    </Pressable>
  );
}
