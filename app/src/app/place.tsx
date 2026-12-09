import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { CircleMap } from '@/components/map/CircleMap';
import type { MapHandle } from '@/components/map/types';
import { Button, Chip, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { PLACE_ICONS, placeIcon } from '@/lib/format';
import { currentPoint } from '@/lib/tracking';
import { type, useTheme } from '@/theme';
import type { Place } from '@/types';

export default function PlaceEditor() {
  const p = useLocalSearchParams<{ circle: string; id?: string; lat?: string; lng?: string }>();
  const t = useTheme();
  const router = useRouter();
  const map = useRef<MapHandle>(null);
  const [name, setName] = useState('');
  const [icon, setIcon] = useState('home');
  const [radius, setRadius] = useState(150);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(p.lat && p.lng ? { lat: Number(p.lat), lng: Number(p.lng) } : null);
  const [search, setSearch] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  const find = async () => {
    const [hit] = await Location.geocodeAsync(search).catch(() => []);
    if (!hit) return setErr('No such address');
    const next = { lat: hit.latitude, lng: hit.longitude };
    setErr(null);
    setPos(next);
    map.current?.focus(next);
  };

  const save = async () => {
    if (!pos) return;
    setBusy(true);
    try {
      const body = { name, icon, radius, lat: pos.lat, lng: pos.lng };
      if (p.id) await api.patch(`/v1/places/${p.id}`, body);
      else await api.post(`/v1/circles/${p.circle}/places`, body);
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ height: 300 }}>
        <CircleMap ref={map} pin={pos ? { ...pos, radius } : undefined} onPressMap={setPos} />
      </View>
      <ScrollView contentContainerStyle={{ padding: 18, gap: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Text style={[type.h1, { color: t.text }]}>{p.id ? 'Edit place' : 'Add a place'}</Text>
        <Text style={[type.small, { color: t.textDim }]}>Tap the map to move the pin, or search an address.</Text>
        <TextField label="Search address" value={search} onChangeText={setSearch} onSubmitEditing={find} returnKeyType="search" />
        <TextField label="Name" value={name} onChangeText={setName} placeholder="Home" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {PLACE_ICONS.map((i) => (
            <Pressable key={i} onPress={() => setIcon(i)} accessibilityLabel={i} style={{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: icon === i ? t.primary : t.surface }}>
              <Ionicons name={placeIcon(i)} size={22} color={icon === i ? t.onPrimary : t.text} />
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {[100, 150, 300, 500, 1000].map((r) => <Chip key={r} label={`${r} m`} selected={radius === r} onPress={() => setRadius(r)} />)}
        </View>
        {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
        <Button title="Save place" onPress={save} loading={busy} disabled={!name.trim() || !pos} />
        <Button title="Cancel" variant="ghost" onPress={() => router.back()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
