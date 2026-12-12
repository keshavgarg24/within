import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { placeIcon } from '@/lib/format';
import { shadow, useTheme } from '@/theme';
import type { MapPerson } from './types';

/** Avatar bubble with a pin tail, a battery glyph and an optional "here for ..." tag. */
export function PersonMarker({ p, onImage, bearing = 0, arrow = true }: { p: MapPerson; onImage?(): void; bearing?: number; arrow?: boolean }) {
  const t = useTheme();
  const ring = p.pinned || p.selected ? t.accent : t.surface;
  const low = p.battery >= 0 && p.battery <= 20 && !p.charging;
  // someone who is really moving shows which way they are heading (relative to how the map is turned)
  const moving = arrow && !p.stale && (p.speed ?? 0) >= 7 && p.heading != null && Number.isFinite(p.heading);
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 60, opacity: p.stale ? 0.62 : 1 }}>
      {p.caption ? (
        <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: t.surface, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 4 }, shadow]}>
          <Ionicons name={placeIcon(p.captionIcon)} size={16} color={t.accent} />
          <Text style={{ color: t.text, fontSize: 12, fontWeight: '700' }}>{p.caption}</Text>
        </View>
      ) : null}
      <View style={[{ padding: 4, borderRadius: 38, backgroundColor: ring }, shadow]}>
        <Avatar name={p.name} avatarKey={p.avatarKey} size={46} onImage={onImage} />
        {moving ? (
          <View style={{ position: 'absolute', right: -4, top: -4, width: 22, height: 22, borderRadius: 11, backgroundColor: t.accent, borderWidth: 2, borderColor: t.surface, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: `${Math.round(p.heading! - bearing)}deg` }] }}>
            <Ionicons name="arrow-up" size={12} color="#fff" />
          </View>
        ) : null}
        {p.battery >= 0 ? (
          <View style={{ position: 'absolute', left: -3, bottom: 0, width: 22, height: 22, borderRadius: 8, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name={p.charging ? 'battery-charging' : low ? 'battery-dead' : p.battery > 60 ? 'battery-full' : 'battery-half'} size={15} color={low ? t.danger : t.success} />
          </View>
        ) : null}
      </View>
      <View style={{ width: 0, height: 0, borderLeftWidth: 8, borderRightWidth: 8, borderTopWidth: 10, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: ring, marginTop: -1 }} />
    </View>
  );
}

export function PlaceDot({ icon }: { icon: string }) {
  const t = useTheme();
  return (
    <View style={[{ width: 28, height: 28, borderRadius: 14, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center' }, shadow]}>
      <Ionicons name={placeIcon(icon)} size={15} color={t.accent} />
    </View>
  );
}

export function RouteDot({ end, event }: { end?: boolean; event?: string }) {
  const t = useTheme();
  const color = event ? t.warning : t.accent;
  const icon = event === 'speeding' ? 'speedometer' : event === 'phone_use' ? 'phone-portrait' : event === 'hard_brake' ? 'hand-left' : event ? 'flash' : end ? 'flag' : null;
  return (
    <View style={{ width: icon ? 28 : 18, height: icon ? 28 : 18, borderRadius: 14, backgroundColor: color, borderWidth: 3, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
      {icon ? <Ionicons name={icon} size={13} color="#fff" /> : null}
    </View>
  );
}
