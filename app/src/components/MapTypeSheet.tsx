import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUi } from '@/store/ui';
import { type, useTheme } from '@/theme';
import type { MapType } from './map/types';
import { Toggle } from './ui';

const TYPES: [MapType, string, 'contrast' | 'map' | 'earth', string][] = [
  ['auto', 'Auto', 'contrast', '#5B6470'],
  ['street', 'Street', 'map', '#6FA8DC'],
  ['satellite', 'Satellite', 'earth', '#2F5D43'],
];

export function MapTypeSheet({ visible, onClose }: { visible: boolean; onClose(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { mapType, setMapType, showPlaces, setShowPlaces } = useUi();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: t.overlay }} onPress={onClose} accessibilityLabel="Close" />
      <View style={{ position: 'absolute', left: 10, right: 10, bottom: insets.bottom + 8, backgroundColor: t.surface, borderRadius: 36, padding: 24, gap: 18 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={[type.h1, { color: t.text }]}>Map type</Text>
          <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close">
            <Ionicons name="close" size={28} color={t.text} />
          </Pressable>
        </View>
        <View style={{ flexDirection: 'row', gap: 14 }}>
          {TYPES.map(([id, label, icon, color]) => (
            <Pressable key={id} onPress={() => setMapType(id)} style={{ flex: 1, alignItems: 'center', gap: 8 }}>
              <View style={{ width: '100%', aspectRatio: 1, borderRadius: 20, backgroundColor: color, alignItems: 'center', justifyContent: 'center', borderWidth: 3, borderColor: mapType === id ? t.accent : 'transparent' }}>
                <Ionicons name={icon} size={36} color="#fff" />
              </View>
              <Text style={[type.small, { color: mapType === id ? t.accent : t.text, fontWeight: mapType === id ? '800' : '500' }]}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={[type.h1, { color: t.text }]}>Map details</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <Ionicons name="location" size={28} color={t.accent} />
          <View style={{ flex: 1 }}>
            <Text style={[type.h2, { color: t.text }]}>Saved places</Text>
            <Text style={[type.small, { color: t.textDim }]}>Show your circle's places</Text>
          </View>
          <Toggle value={showPlaces} onChange={setShowPlaces} />
        </View>
      </View>
    </Modal>
  );
}
