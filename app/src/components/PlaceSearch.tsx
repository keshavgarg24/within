import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SearchField } from '@/components/ui';
import { placeIcon } from '@/lib/format';
import { resolvePlace, suggestPlaces } from '@/lib/places';
import { currentPoint } from '@/lib/tracking';
import { radius, type, useTheme } from '@/theme';
import type { Place, PlaceHit } from '@/types';

export type Picked = { name: string; address: string; lat: number; lng: number };

/**
 * Search a place with suggestions as you type, ranked around you: saved places of your circles first, then Apple's
 * place search on iPhone or OpenStreetMap elsewhere. Falls back to a plain address lookup if suggestions are down.
 */
export function PlaceSearch({ saved = [], onPick, placeholder = 'Search a place or address', autoFocus }: { saved?: Place[]; onPick(p: Picked): void; placeholder?: string; autoFocus?: boolean }) {
  const t = useTheme();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<PlaceHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    currentPoint().then((p) => p && setNear({ lat: p.lat, lng: p.lng }));
  }, []);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setHits([]);
      return;
    }
    const mine = ++seq.current;
    setBusy(true);
    const id = setTimeout(async () => {
      let found = await suggestPlaces(text, near);
      if (found.length === 0) {
        // suggestions are unavailable: a plain address lookup still works on both platforms
        const geo = await Location.geocodeAsync(text).catch(() => []);
        found = geo.slice(0, 3).map((g) => ({ name: text, subtitle: 'Address', lat: g.latitude, lng: g.longitude, kind: '', source: 'osm' as const }));
      }
      if (mine === seq.current) {
        setHits(found);
        setBusy(false);
      }
    }, 240);
    return () => clearTimeout(id);
  }, [q, near?.lat, near?.lng]);

  const choose = async (h: PlaceHit) => {
    setBusy(true);
    const r = await resolvePlace(h, near);
    setBusy(false);
    if (r) onPick({ name: r.name, address: r.subtitle, lat: r.lat, lng: r.lng });
  };

  const showSaved = q.trim().length < 2 && saved.length > 0;
  return (
    <View style={{ gap: 10 }}>
      <SearchField value={q} onChangeText={setQ} placeholder={placeholder} autoFocus={autoFocus} />
      {busy ? <ActivityIndicator color={t.accent} style={{ alignSelf: 'flex-start', marginLeft: 8 }} /> : null}
      <View style={{ backgroundColor: hits.length || showSaved ? t.surface : 'transparent', borderRadius: radius.lg, overflow: 'hidden' }}>
        {showSaved
          ? saved.map((p, i) => (
              <Row key={p.id} first={i === 0} icon={placeIcon(p.icon)} title={p.name} subtitle="Saved place" onPress={() => onPick({ name: p.name, address: '', lat: p.lat, lng: p.lng })} />
            ))
          : hits.map((h, i) => (
              <Row key={`${h.name}${h.subtitle}${i}`} first={i === 0} icon={h.source === 'saved' ? 'star' : 'location-outline'} title={h.name} subtitle={h.subtitle} onPress={() => choose(h)} />
            ))}
      </View>
      {q.trim().length >= 2 && !busy && hits.length === 0 ? <Text style={[type.small, { color: t.textDim, textAlign: 'center' }]}>No places found. Try a street or a nearby landmark.</Text> : null}
    </View>
  );
}

function Row({ icon, title, subtitle, onPress, first }: { icon: keyof typeof Ionicons.glyphMap; title: string; subtitle: string; onPress(): void; first: boolean }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderTopWidth: first ? 0 : 1, borderTopColor: t.border, opacity: pressed ? 0.7 : 1 })}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={18} color={t.accent} />
      </View>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={[type.body, { color: t.text, fontWeight: '600' }]}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
}
