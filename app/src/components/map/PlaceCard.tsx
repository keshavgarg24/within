import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { Linking, Pressable, Text, View } from 'react-native';
import { GROUPS, type GroupId, type PlaceInfo } from '@/lib/map/categories.ts';
import { directions } from '@/lib/geo';
import { useUi } from '@/store/ui';
import { shadow, type, useTheme, z } from '@/theme';
import type { IconName } from '@/components/ui';

const ICON: Record<GroupId, IconName> = {
  food: 'restaurant', shop: 'bag-handle', health: 'medkit', learn: 'school', stay: 'bed', worship: 'flower', civic: 'shield-checkmark',
  move: 'bus', money: 'card', fun: 'ticket', nature: 'leaf', service: 'construct',
};

// only a plain phone number is handed to the dialler
const phoneOk = (p?: string) => !!p && /^\+?[0-9 ()-]{5,20}$/.test(p.trim());

/** What a tapped place shows: name, kind, address and the things a person does next (go there, call, visit, save). */
export function PlaceCard({ place, bottom, onClose }: { place: PlaceInfo; bottom: number; onClose(): void }) {
  const t = useTheme();
  const router = useRouter();
  const circleId = useUi((s) => s.circleId);
  const color = place.group ? GROUPS[place.group].color : t.accent;
  const act = (icon: IconName, label: string, onPress: () => void, primary = false) => (
    <Pressable
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: z(40), borderRadius: 20, backgroundColor: primary ? t.primary : t.surfaceAlt }}
    >
      <Ionicons name={icon} size={z(17)} color={primary ? t.onPrimary : t.text} />
      <Text style={{ color: primary ? t.onPrimary : t.text, fontWeight: '700', fontSize: z(13) }}>{label}</Text>
    </Pressable>
  );
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom }}>
      <View style={[{ backgroundColor: t.surface, borderRadius: 24, padding: 16, gap: 12 }, shadow]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: z(44), height: z(44), borderRadius: 14, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={place.group ? ICON[place.group] : 'location'} size={z(22)} color="#fff" />
          </View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={2} style={[type.h2, { color: t.text }]}>{place.name}</Text>
            <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>
              {place.category}
              {place.brand && place.brand !== place.name ? ` · ${place.brand}` : ''}
            </Text>
          </View>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={z(24)} color={t.textDim} />
          </Pressable>
        </View>
        {place.address ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Ionicons name="location-outline" size={z(17)} color={t.textDim} style={{ marginTop: 1 }} />
            <Text style={[type.small, { color: t.text, flex: 1 }]}>{place.address}</Text>
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {act('navigate', 'Directions', () => void directions(place.lat, place.lng, place.name), true)}
          {phoneOk(place.phone) ? act('call', 'Call', () => void Linking.openURL(`tel:${place.phone!.replace(/[^\d+]/g, '')}`).catch(() => {})) : null}
          {place.website ? act('globe-outline', 'Website', () => void Linking.openURL(place.website!).catch(() => {})) : null}
          {circleId
            ? act('add-circle-outline', 'Save place', () => {
                onClose();
                router.push({ pathname: '/place', params: { circle: circleId, lat: String(place.lat), lng: String(place.lng), name: place.name } } as never);
              })
            : null}
        </View>
      </View>
    </View>
  );
}
