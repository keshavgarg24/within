import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Battery, useWhere } from '@/components/MemberRow';
import { ago } from '@/lib/format';
import { formatDistance } from '@/lib/units';
import { directions, distance } from '@/lib/geo';
import { usePinned } from '@/store/pinned';
import { shadow, useTheme, z } from '@/theme';
import type { Member, Point } from '@/types';

/** The person the home screen follows: where they are, how far, and one tap to go there in any maps app. */
export function PinnedCard({ m, from, top, onOpen, onFocus }: { m: Member; from?: Point | null; top: number; onOpen(): void; onFocus(): void }) {
  const t = useTheme();
  const where = useWhere(m);
  const l = m.location!;
  const away = from ? distance(from, l) : null;
  return (
    <View style={[{ position: 'absolute', left: 14, right: 14, top, backgroundColor: t.surface, borderRadius: 20, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: t.border }, shadow]}>
      <Pressable onPress={onFocus} accessibilityLabel={`Show ${m.user.display_name} on the map`}>
        <Avatar name={m.user.display_name} avatarKey={m.user.avatar_key} size={z(46)} />
      </Pressable>
      <Pressable onPress={onOpen} style={{ flex: 1, gap: 1 }} accessibilityRole="button">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="pin" size={13} color={t.accent} />
          <Text numberOfLines={1} style={{ color: t.text, fontSize: z(16), fontWeight: '800', flexShrink: 1 }}>{m.user.display_name}</Text>
          <Battery m={m} />
        </View>
        <Text numberOfLines={1} style={{ color: t.textDim, fontSize: z(13) }}>{where}</Text>
        <Text numberOfLines={1} style={{ color: t.textDim, fontSize: z(12) }}>{away !== null ? `${formatDistance(away)} from you · ` : ''}{ago(l.ts)}</Text>
      </Pressable>
      <Pressable onPress={() => void directions(l.lat, l.lng, m.user.display_name)} accessibilityLabel={`Directions to ${m.user.display_name}`} style={{ width: z(42), height: z(42), borderRadius: z(21), backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="navigate" size={z(20)} color={t.onPrimary} />
      </Pressable>
    </View>
  );
}
