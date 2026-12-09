import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ReactNode, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  Switch,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import { radius, space, type, useTheme } from '@/theme';

export type IconName = keyof typeof Ionicons.glyphMap;

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'soft' | 'ghost' | 'danger';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  const bg = { primary: t.primary, soft: t.primarySoft, ghost: 'transparent', danger: t.danger }[variant];
  const fg = { primary: t.onPrimary, soft: t.text, ghost: t.accent, danger: '#fff' }[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={off}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        {
          height: 52,
          borderRadius: radius.pill,
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'row',
          gap: 8,
          paddingHorizontal: space.xl,
          opacity: off ? 0.55 : pressed ? 0.85 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={20} color={fg} /> : null}
      {!loading && <Text style={{ color: fg, fontSize: 16, fontWeight: '700' }}>{title}</Text>}
    </Pressable>
  );
}

export function TextField({ label, error, style, ...props }: TextInputProps & { label: string; error?: string | null }) {
  const t = useTheme();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={[type.small, { color: t.textDim }]}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={t.textDim}
        onFocus={(e) => {
          setFocus(true);
          props.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocus(false);
          props.onBlur?.(e);
        }}
        style={[
          {
            height: 52,
            borderRadius: radius.md,
            borderWidth: 1.5,
            borderColor: error ? t.danger : focus ? t.accent : t.border,
            backgroundColor: t.surface,
            color: t.text,
            paddingHorizontal: space.lg,
            fontSize: 16,
          },
          style,
        ]}
      />
      {error ? <Text style={[type.small, { color: t.danger }]}>{error}</Text> : null}
    </View>
  );
}

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const t = useTheme();
  const base: ViewStyle = {
    backgroundColor: t.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: t.border,
    padding: space.lg,
  };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [base, { opacity: pressed ? 0.85 : 1 }, style]}>
      {children}
    </Pressable>
  );
}

export function Row({
  icon,
  title,
  subtitle,
  right,
  onPress,
  danger,
}: {
  icon?: IconName;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: 14,
        paddingHorizontal: space.lg,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {icon ? (
        <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: danger ? t.danger + '22' : t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icon} size={19} color={danger ? t.danger : t.accent} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { color: danger ? t.danger : t.text, fontWeight: '600' }]}>{title}</Text>
        {subtitle ? <Text style={[type.small, { color: t.textDim, marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={t.textDim} /> : null)}
    </Pressable>
  );
}

export function Empty({ icon, title, body }: { icon: IconName; title: string; body?: string }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', padding: space.xxl, gap: 8 }}>
      <View style={{ width: 64, height: 64, borderRadius: 22, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={30} color={t.accent} />
      </View>
      <Text style={[type.h2, { color: t.text, textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{body}</Text> : null}
    </View>
  );
}

export function Pill({ text, tone = 'soft' }: { text: string; tone?: 'soft' | 'success' | 'warning' | 'danger' }) {
  const t = useTheme();
  const color = { soft: t.accent, success: t.success, warning: t.warning, danger: t.danger }[tone];
  return (
    <View style={{ backgroundColor: color + '22', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <Text style={[type.tiny, { color }]}>{text}</Text>
    </View>
  );
}

/** The app's switch: brand colour when on. */
export function Toggle({ value, onChange }: { value: boolean; onChange(v: boolean): void }) {
  const t = useTheme();
  return <Switch value={value} onValueChange={onChange} trackColor={{ true: t.accent }} />;
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress(): void; icon?: IconName }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 18, height: 44, borderRadius: 18, backgroundColor: selected ? t.primary : t.primarySoft }}
    >
      {icon ? <Ionicons name={icon} size={18} color={selected ? t.onPrimary : t.text} /> : null}
      {label ? <Text style={{ color: selected ? t.onPrimary : t.text, fontWeight: '700', fontSize: 14 }}>{label}</Text> : null}
    </Pressable>
  );
}
