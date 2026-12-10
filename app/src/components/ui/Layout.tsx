import { Ionicons } from '@expo/vector-icons';
import { ReactNode } from 'react';
import { Pressable, StyleProp, Text, View, ViewStyle } from 'react-native';
import { radius, space, type, useTheme, z } from '@/theme';
import type { IconName } from './Button';

export function Card({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) {
  const t = useTheme();
  const base: ViewStyle = { backgroundColor: t.surface, borderRadius: radius.lg, padding: space.lg };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [base, { opacity: pressed ? 0.86 : 1 }, style]}>
      {children}
    </Pressable>
  );
}

/** A rounded container for rows that sit together, divided by hairlines (the Settings look). */
export function Group({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const kids = (Array.isArray(children) ? children : [children]).flat().filter(Boolean) as ReactNode[];
  return (
    <View style={[{ backgroundColor: t.surface, borderRadius: radius.lg, overflow: 'hidden' }, style]}>
      {kids.map((k, i) => (
        <View key={i} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: t.border }}>
          {k}
        </View>
      ))}
    </View>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.lg, marginBottom: 2, marginHorizontal: 6 }}>
      <Text style={[type.small, { color: t.textDim, textTransform: 'uppercase', letterSpacing: 0.9, fontWeight: '700' }]}>{children}</Text>
      {action}
    </View>
  );
}

/** One line in a Group: icon tile, title, optional subtitle, and a right-hand control or chevron. */
export function Row({
  icon,
  tint,
  title,
  subtitle,
  right,
  onPress,
  danger,
  badge,
}: {
  icon?: IconName;
  tint?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  badge?: string | number;
}) {
  const t = useTheme();
  const color = danger ? t.danger : tint ?? t.accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: z(11), paddingHorizontal: space.lg, opacity: pressed ? 0.7 : 1, minHeight: z(53) })}
    >
      {icon ? (
        <View style={{ width: z(33), height: z(33), borderRadius: 10, backgroundColor: color + '1f', alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icon} size={z(18)} color={color} />
        </View>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text style={[type.body, { color: danger ? t.danger : t.text, fontWeight: '600' }]}>{title}</Text>
        {subtitle ? <Text style={[type.small, { color: t.textDim, marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {badge ? (
        <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: t.danger, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 }}>
          <Text style={{ color: '#fff', fontSize: 12, fontWeight: '800' }}>{badge}</Text>
        </View>
      ) : null}
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={t.textDim} /> : null)}
    </Pressable>
  );
}
