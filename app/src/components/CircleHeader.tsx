import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUi } from '@/store/ui';
import { radius, shadow, type, useTheme, z } from '@/theme';
import type { Circle } from '@/types';
import { Glass } from './Glass';

/** Settings on the left, the circle switcher in the middle, the inbox on the right. */
export function CircleHeader({ circles, circle }: { circles?: Circle[]; circle?: Circle }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const unread = useUi((s) => s.unread);
  const [open, setOpen] = useState(false);

  const row = (label: string, onPress: () => void, right?: string, bold?: boolean) => (
    <Pressable key={label} onPress={() => { setOpen(false); onPress(); }} style={{ padding: 16, flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text numberOfLines={1} style={[type.body, { color: t.text, fontWeight: bold ? '800' : '500', flexShrink: 1 }]}>{label}</Text>
      {right ? <Text style={[type.small, { color: t.textDim }]}>{right}</Text> : null}
    </Pressable>
  );

  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 4, left: 14, right: 14, zIndex: 20 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Glass onPress={() => router.push('/settings')} label="Settings" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
          <Ionicons name="settings-outline" size={z(21)} color={t.text} />
        </Glass>
        <View style={{ flex: 1 }}>
          <Glass onPress={() => setOpen((v) => !v)} label="Choose space" style={{ height: z(44), borderRadius: 14, flexDirection: 'row', paddingHorizontal: 16, justifyContent: 'space-between' }}>
            <Text numberOfLines={1} style={[type.h2, { color: t.text, flexShrink: 1 }]}>{circle?.name ?? 'No space yet'}</Text>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={z(18)} color={t.text} />
          </Glass>
        </View>
        <Glass onPress={() => router.push('/notifications')} label="Inbox" style={{ width: z(44), height: z(44), borderRadius: 14 }}>
          <Ionicons name="mail-outline" size={z(21)} color={t.text} />
          {unread ? <View style={{ position: 'absolute', top: 12, right: 12, width: 10, height: 10, borderRadius: 5, backgroundColor: t.danger }} /> : null}
        </Glass>
      </View>
      {open ? (
        <View style={[{ marginTop: 8, borderRadius: radius.lg, backgroundColor: t.surface }, shadow]}>
          {circles?.map((c) => row(c.name, () => useUi.getState().setCircle(c.id), `${c.members} people`, c.id === circle?.id))}
          {circle ? row('Manage this space', () => router.push(`/circle/${circle.id}`)) : null}
          {row('Create or join a space', () => router.push('/join'))}
        </View>
      ) : null}
    </View>
  );
}
