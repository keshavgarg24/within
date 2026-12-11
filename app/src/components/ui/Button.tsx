import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Pressable, StyleProp, Text, ViewStyle } from 'react-native';
import { space, useTheme, z } from '@/theme';

export type IconName = keyof typeof Ionicons.glyphMap;
type Variant = 'primary' | 'accent' | 'soft' | 'ghost' | 'danger' | 'outline';

/** The app's button. Primary and accent are the brand rose; soft and outline are quiet. */
export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'lg',
  icon,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: Variant;
  size?: 'lg' | 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const bg = { primary: t.primary, accent: '#a63d60', soft: t.primarySoft, ghost: 'transparent', danger: t.danger, outline: 'transparent' }[variant];
  const fg = { primary: t.onPrimary, accent: '#fff', soft: t.text, ghost: t.accent, danger: '#fff', outline: t.text }[variant];
  const h = z({ lg: 52, md: 45, sm: 37 }[size]);
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        {
          minHeight: h,
          paddingVertical: 4,
          borderRadius: size === 'sm' ? 11 : 16,
          backgroundColor: bg,
          borderWidth: variant === 'outline' ? 1.5 : 0,
          borderColor: t.border,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          paddingHorizontal: size === 'sm' ? space.lg : space.xl,
          opacity: off ? 0.5 : pressed ? 0.86 : 1,
          transform: [{ scale: pressed ? 0.985 : 1 }],
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={z(size === 'sm' ? 17 : 20)} color={fg} /> : null}
      {!loading && <Text numberOfLines={2} maxFontSizeMultiplier={1.3} style={{ color: fg, fontSize: z(size === 'sm' ? 14.5 : 16.5), fontWeight: '700', textAlign: 'center', flexShrink: 1 }}>{title}</Text>}
    </Pressable>
  );
}
