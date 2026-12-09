import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Pressable, Switch, Text, View } from 'react-native';
import { radius, type, useTheme } from '@/theme';
import type { IconName } from './Button';

export function Toggle({ value, onChange, disabled }: { value: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  const t = useTheme();
  return <Switch value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: t.accent, false: t.border }} />;
}

export function Chip({ label, selected, onPress, icon }: { label: string; selected?: boolean; onPress(): void; icon?: IconName }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{ flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 16, height: 42, borderRadius: 16, backgroundColor: selected ? t.primary : t.primarySoft }}
    >
      {icon ? <Ionicons name={icon} size={17} color={selected ? t.onPrimary : t.text} /> : null}
      {label ? <Text style={{ color: selected ? t.onPrimary : t.text, fontWeight: '700', fontSize: 14 }}>{label}</Text> : null}
    </Pressable>
  );
}

export function Segmented<T extends string>({ options, value, onChange }: { options: { id: T; label: string }[]; value: T; onChange(v: T): void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: t.primarySoft, borderRadius: 14, padding: 3 }}>
      {options.map((o) => (
        <Pressable
          key={o.id}
          onPress={() => onChange(o.id)}
          accessibilityRole="button"
          accessibilityState={{ selected: o.id === value }}
          style={{ flex: 1, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: o.id === value ? t.surface : 'transparent' }}
        >
          <Text style={{ color: o.id === value ? t.text : t.textDim, fontWeight: '700', fontSize: 14 }}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Pill({ text, tone = 'soft' }: { text: string; tone?: 'soft' | 'success' | 'warning' | 'danger' | 'neutral' }) {
  const t = useTheme();
  const color = { soft: t.accent, success: t.success, warning: t.warning, danger: t.danger, neutral: t.textDim }[tone];
  return (
    <View style={{ backgroundColor: color + '22', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, alignSelf: 'flex-start' }}>
      <Text style={[type.tiny, { color }]}>{text}</Text>
    </View>
  );
}
