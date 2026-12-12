import { Ionicons } from '@expo/vector-icons';
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMapLayers } from '@/store/mapLayers';
import { useUi } from '@/store/ui';
import { type, useTheme } from '@/theme';
import type { MapType } from './map/types';
import { Toggle } from './ui';

const TYPES: [MapType, string, 'map' | 'earth' | 'layers' | 'triangle', string][] = [
  ['street', 'Street', 'map', '#6FA8DC'],
  ['hybrid', 'Hybrid', 'layers', '#3C6E8F'],
  ['satellite', 'Satellite', 'earth', '#2F5D43'],
  ['terrain', 'Terrain', 'triangle', '#9C8466'],
];

export function MapTypeSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const ui = useUi();
  const { mapType, setMapType } = ui;
  const trafficReady = useMapLayers((s) => s.traffic !== null);
  const android = Platform.OS === 'android';
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: t.overlay }} onPress={onClose} accessibilityLabel="Close" />
      <View style={{ position: 'absolute', left: 10, right: 10, bottom: insets.bottom + 8, maxHeight: '88%', backgroundColor: t.surface, borderRadius: 36, padding: 24 }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 18 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={[type.h1, { color: t.text }]}>Map type</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={28} color={t.text} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {TYPES.map(([id, label, icon, color]) => (
            <Pressable key={id} onPress={() => setMapType(id)} style={{ flex: 1, alignItems: 'center', gap: 8 }}>
              <View style={{ width: '100%', aspectRatio: 1, borderRadius: 20, backgroundColor: color, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: mapType === id || (mapType === 'auto' && id === 'street') ? t.accent : 'transparent' }}>
                <Ionicons name={icon} size={30} color="#fff" />
              </View>
              <Text style={[type.small, { color: (mapType === id || (mapType === 'auto' && id === 'street')) ? t.accent : t.text, fontWeight: mapType === id ? '800' : '500' }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[type.h1, { color: t.text }]}>Map details</Text>
        {([
          ['showPlaces', 'location', "Saved places", "Show your space's places", true],
          ['traffic', 'car', 'Traffic', android ? 'Live traffic on roads (TomTom)' : 'Live traffic on roads (Apple Maps)', !android || trafficReady],
          ['buildings', 'business', '3D buildings', 'Raised buildings in cities (tilt with two fingers)', true],
          ['pois', 'restaurant', 'Points of interest', 'Shops, food, schools, hospitals and landmarks', true],
          ['businesses', 'storefront', 'More businesses', 'Shops and services with phone, website and address (Overture Maps)', android],
        ] as const)
          .filter((r) => r[4])
          .map(([key, icon, title, sub]) => (
            <View key={key} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
              <Ionicons name={icon} size={26} color={t.accent} />
              <View style={{ flex: 1 }}>
                <Text style={[type.h2, { color: t.text }]}>{title}</Text>
                <Text style={[type.small, { color: t.textDim }]}>{sub}</Text>
              </View>
              <Toggle value={ui[key]} onChange={(v) => ui.setMapDetail(key, v)} />
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}
