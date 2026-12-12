import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle } from '@/components/map/types';
import { PlaceSearch } from '@/components/PlaceSearch';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Banner, Button, Chip, TextField } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { address } from '@/lib/geo';
import { PLACE_ICONS, placeIcon } from '@/lib/format';
import { currentPoint } from '@/lib/tracking';
import { radius as r, type, useTheme } from '@/theme';
import type { Place } from '@/types';

/** Add or edit a saved place: find it by name or address, or tap the map; choose an icon and how close counts as "there". */
export default function PlaceEditor() {
  const p = useLocalSearchParams<{ circle: string; id?: string; lat?: string; lng?: string; name?: string }>();
  const t = useTheme();
  const router = useRouter();
  const map = useRef<MapHandle>(null);
  const [name, setName] = useState(p.name ?? '');
  const [icon, setIcon] = useState('home');
  const [radius, setRadius] = useState(150);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(p.lat && p.lng ? { lat: Number(p.lat), lng: Number(p.lng) } : null);
  const [addr, setAddr] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (p.id) {
      api.get<Place[]>(`/v1/circles/${p.circle}/places`).then((all) => {
        const x = all.find((a) => a.id === p.id);
        if (!x) return;
        setName(x.name);
        setIcon(x.icon);
        setRadius(x.radius);
        setPos(x);
        map.current?.focus(x);
      });
    } else if (!pos) {
      currentPoint().then((c) => {
        if (c) {
          setPos(c);
          map.current?.focus(c);
        }
      });
    }
  }, []);

  useEffect(() => {
    if (pos) address(pos.lat, pos.lng).then(setAddr);
  }, [pos?.lat.toFixed(4), pos?.lng.toFixed(4)]);

  const save = async () => {
    if (!pos) return;
    setBusy(true);
    setErr(null);
    try {
      const body = { name: name.trim(), icon, radius, lat: pos.lat, lng: pos.lng };
      if (p.id) await api.patch(`/v1/places/${p.id}`, body);
      else await api.post(`/v1/circles/${p.circle}/places`, body);
      router.back();
    } catch (e) {
      const limit = e instanceof ApiError ? e.limit : null;
      setErr(limit ? `This space can hold ${limit.limit} places. Ask for a higher limit in Settings, Limits.` : e instanceof Error ? e.message : 'Could not save');
      setBusy(false);
    }
  };

  return (
    <ScreenFrame title={p.id ? 'Edit place' : 'Add a place'} modal scroll={false} keyboard>
      <View style={{ height: 230, borderRadius: r.lg, overflow: 'hidden' }}>
        <CircleMap ref={map} pin={pos ? { ...pos, radius } : undefined} onPressMap={setPos} />
      </View>
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {searching || !pos ? (
          <PlaceSearch
            autoFocus={searching}
            onPick={(hit) => {
              setPos({ lat: hit.lat, lng: hit.lng });
              if (!name) setName(hit.name);
              map.current?.focus(hit);
              setSearching(false);
            }}
          />
        ) : (
          <Pressable onPress={() => setSearching(true)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', backgroundColor: t.surface, borderRadius: r.md, padding: 14 }}>
            <Ionicons name="search" size={18} color={t.textDim} />
            <Text numberOfLines={2} style={[type.body, { color: t.text, flex: 1 }]}>{addr || 'Search for a place or tap the map'}</Text>
            <Text style={[type.small, { color: t.accent, fontWeight: '800' }]}>Change</Text>
          </Pressable>
        )}
        <TextField label="Name" icon="bookmark-outline" value={name} onChangeText={setName} placeholder="Home, School, Grandma's" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {PLACE_ICONS.map((i) => (
            <Pressable key={i} onPress={() => setIcon(i)} accessibilityLabel={i} accessibilityState={{ selected: icon === i }} style={{ width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: icon === i ? t.primary : t.surface }}>
              <Ionicons name={placeIcon(i)} size={22} color={icon === i ? t.onPrimary : t.text} />
            </Pressable>
          ))}
        </View>
        <Text style={[type.small, { color: t.textDim, marginLeft: 4 }]}>How close counts as being there</Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {[100, 150, 300, 500, 1000].map((x) => (
            <Chip key={x} label={`${x} m`} selected={radius === x} onPress={() => setRadius(x)} />
          ))}
        </View>
        {err ? <Banner tone="danger" title={err} /> : null}
        <Button title="Save place" variant="accent" onPress={save} loading={busy} disabled={!name.trim() || !pos} />
      </ScrollView>
    </ScreenFrame>
  );
}
