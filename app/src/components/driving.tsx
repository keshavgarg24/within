import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { type, useTheme } from '@/theme';
import type { DriveStats } from '@/types';
import type { IconName } from './ui';

export const EVENT_KINDS: [keyof DriveStats & string, string, IconName, string][] = [
  ['speeding', 'Speeding', 'speedometer-outline', '#FF8A75'],
  ['phone_use', 'Distracted', 'phone-portrait-outline', '#79D6F5'],
  ['rapid_accel', 'Rapid acceleration', 'flash-outline', '#FF9AE6'],
  ['hard_brake', 'Hard braking', 'hand-left-outline', '#FFD958'],
];

export function Trend({ now, before }: { now: number; before: number }) {
  const t = useTheme();
  const icon = now > before ? 'trending-up' : now < before ? 'trending-down' : 'arrow-forward';
  return <Ionicons name={icon} size={18} color={now > before ? t.danger : now < before ? t.success : t.textDim} />;
}

export function EventRow({ icon, color, label, now, before }: { icon: IconName; color: string; label: string; now: number; before: number }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={20} color="#0F0E12" />
      </View>
      <Text style={[type.body, { color: t.text, flex: 1 }]}>{label}</Text>
      <Text style={[type.h2, { color: t.text }]}>{now}</Text>
      <Trend now={now} before={before} />
    </View>
  );
}
