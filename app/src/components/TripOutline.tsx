import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { clock, duration } from '@/lib/format';
import { shadow, useTheme } from '@/theme';

type LL = [number, number]; // [lat, lng]
export type TripPoint = { key: string; label: string; lat: number; lng: number; atMs: number; inMs: number; km: number; icon: keyof typeof Ionicons.glyphMap };

const hav = (a: LL, b: LL) => {
  const r = Math.PI / 180;
  const x = Math.sin(((b[0] - a[0]) * r) / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(((b[1] - a[1]) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(x));
};

/**
 * The main points of a trip: where it started, three milestones along the way and where it ended, each with the time of
 * day, how long into the trip it was and how far. The time comes from the same share of the duration as the distance.
 */
export function tripPoints(path: LL[] | undefined, startIso?: string, endIso?: string): TripPoint[] {
  if (!path || path.length < 2 || !startIso || !endIso) return [];
  const cum = [0];
  path.forEach((p, i) => i && cum.push(cum[i - 1]! + hav(path[i - 1]!, p)));
  const total = cum[cum.length - 1] || 1;
  const startMs = Date.parse(startIso);
  const span = Date.parse(endIso) - startMs;
  const at = (f: number) => {
    const d = f * total;
    let i = cum.findIndex((c) => c >= d);
    if (i <= 0) i = f <= 0 ? 1 : path.length - 1;
    const seg = cum[i]! - cum[i - 1]! || 1;
    const k = (d - cum[i - 1]!) / seg;
    return { lat: path[i - 1]![0] + (path[i]![0] - path[i - 1]![0]) * k, lng: path[i - 1]![1] + (path[i]![1] - path[i - 1]![1]) * k };
  };
  const mk = (f: number, key: string, label: string, icon: TripPoint['icon']): TripPoint => ({ key, label, ...at(f), atMs: startMs + f * span, inMs: f * span, km: (f * total) / 1000, icon });
  return [mk(0, 'start', 'Start', 'radio-button-on'), mk(0.25, 'q1', 'A quarter of the way', 'ellipse'), mk(0.5, 'q2', 'Halfway', 'ellipse'), mk(0.75, 'q3', 'Three quarters', 'ellipse'), mk(1, 'end', 'End', 'flag')];
}

/** The strip of main points under the map, and the tooltip for the one that is chosen. */
export function TripOutline({ points, active, onSelect, names }: { points: TripPoint[]; active: number; onSelect(i: number): void; names?: { start?: string; end?: string } }) {
  const t = useTheme();
  const p = points[active];
  if (!p) return null;
  const place = p.key === 'start' ? names?.start : p.key === 'end' ? names?.end : undefined;
  return (
    <View pointerEvents="box-none" style={{ gap: 10, paddingHorizontal: 12 }}>
      <View style={[{ alignSelf: 'center', maxWidth: '94%', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 18, backgroundColor: t.scheme === 'dark' ? 'rgba(28,28,36,0.96)' : 'rgba(255,255,255,0.97)' }, shadow]}>
        <Text style={{ color: t.accent, fontSize: 12, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase' }}>{p.label}</Text>
        <Text style={{ color: t.text, fontSize: 19, fontWeight: '800' }}>{clock(new Date(p.atMs).toISOString())}</Text>
        {place ? <Text numberOfLines={1} style={{ color: t.text, fontSize: 13.5 }}>{place}</Text> : null}
        <Text style={{ color: t.textDim, fontSize: 12.5 }}>{p.inMs ? `${duration(p.inMs)} into the trip` : 'The trip began here'} · {p.km.toFixed(1)} km so far</Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 4, alignItems: 'center' }}>
        {points.map((x, i) => (
          <Pressable
            key={x.key}
            onPress={() => { Haptics.selectionAsync().catch(() => {}); onSelect(i); }}
            accessibilityRole="button"
            accessibilityLabel={`${x.label}, ${clock(new Date(x.atMs).toISOString())}`}
            style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 13, height: 38, borderRadius: 19, backgroundColor: i === active ? t.accent : t.scheme === 'dark' ? 'rgba(28,28,36,0.94)' : 'rgba(255,255,255,0.96)' }, shadow]}
          >
            <Ionicons name={x.icon} size={x.icon === 'ellipse' ? 10 : 16} color={i === active ? '#fff' : t.accent} />
            <Text style={{ color: i === active ? '#fff' : t.text, fontWeight: '700', fontSize: 13 }}>{clock(new Date(x.atMs).toISOString())}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
