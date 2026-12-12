import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';
import { useEffect, useState } from 'react';
import { address } from '@/lib/geo';
import { ago, motion, ROAD_SPEED, since } from '@/lib/format';
import { shadow, type, useTheme, z } from '@/theme';
import type { Member } from '@/types';
import { Avatar } from './Avatar';

/** "At Home", "Driving · 40 km/h", or the street the person is on. */
export function useWhere(m: Member | undefined): string {
  const [street, setStreet] = useState('');
  const l = m?.location;
  const moving = !!l && l.speed >= ROAD_SPEED;
  useEffect(() => {
    setStreet('');
    if (l && !m?.place && !moving && !m?.bubble) address(l.lat, l.lng).then(setStreet);
  }, [m?.place?.id, m?.bubble, moving, l?.lat.toFixed(4), l?.lng.toFixed(4)]);
  if (!m) return '';
  if (!m.sharing) return 'Location sharing paused';
  if (!l) return 'No location yet';
  if (m.bubble) return 'In a bubble';
  if (m.place) return `At ${m.place.name}`;
  if (moving) return motion(l.speed);
  return street ? `Near ${street}` : 'Locating…';
}

export function Battery({ m, large }: { m: Member; large?: boolean }) {
  const t = useTheme();
  const b = m.location?.battery ?? -1;
  if (b < 0) return null;
  const low = b <= 20 && !m.location!.charging;
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: t.surface, borderRadius: 14, paddingHorizontal: large ? 12 : 9, paddingVertical: large ? 8 : 4 }, shadow]}>
      <Ionicons name={m.location!.charging ? 'battery-charging' : low ? 'battery-dead' : 'battery-half'} size={large ? 18 : 15} color={low ? t.danger : t.success} />
      <Text style={{ color: t.text, fontWeight: '700', fontSize: large ? 15 : 12 }}>{b}%</Text>
    </View>
  );
}

export function MemberRow({ m, isMe, onPress }: { m: Member; isMe: boolean; onPress(): void }) {
  const t = useTheme();
  const where = useWhere(m);
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', gap: z(14), alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
      <View style={{ alignItems: 'center' }}>
        <Avatar name={m.user.display_name} avatarKey={m.user.avatar_key} size={z(58)} square />
        <View style={{ marginTop: -12 }}>
          <Battery m={m} />
        </View>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{isMe ? 'You' : m.user.display_name}{m.label ? ` · ${m.label}` : ''}</Text>
        <Text numberOfLines={1} style={[type.body, { color: t.textDim }]}>{where}</Text>
        <Text style={[type.small, { color: t.textDim }]}>
          {m.since && m.location && m.location.speed <= 0.7 ? since(m.since) : m.location ? `Updated ${ago(m.location.ts)}` : ''}
        </Text>
      </View>
    </Pressable>
  );
}
