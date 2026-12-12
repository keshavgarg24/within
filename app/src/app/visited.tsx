import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { Illustration } from '@/components/brand/Illustration';
import { Sheet } from '@/components/chat/Sheet';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Card, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api, friendly, uploadMedia } from '@/lib/api';
import { preparePhoto } from '@/lib/chat/media';
import { dayLabel } from '@/lib/format';
import { address } from '@/lib/geo';
import { type, useTheme } from '@/theme';

type Ref = { id: string; display_name: string; avatar_key: string | null };
type Visit = { id: string; name: string; lat: number; lng: number; note: string; media_keys: string[]; with: Ref[]; visited_at: string };
type Suggestion = { lat: number; lng: number; start: string; end: string; with: Ref[]; cell: string; together: boolean; minutes: number };
type Draft = { id?: string; name: string; note: string; lat: number; lng: number; at: string; keys: string[]; with: string[] };

/** A journal of the places you have been: photos, the day, who was there. The app suggests spots you stayed at. */
export default function Visited() {
  const t = useTheme();
  const list = useQuery(() => api.get<Visit[]>('/v1/visited'), []);
  const tips = useQuery(() => api.get<Suggestion[]>('/v1/visited-suggestions').catch(() => [] as Suggestion[]), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [where, setWhere] = useState<Record<string, string>>({});
  useEffect(() => {
    tips.data?.forEach((s) => address(s.lat, s.lng).then((a) => setWhere((w) => ({ ...w, [s.cell]: a }))).catch(() => {}));
  }, [tips.data]);

  const accept = (s: Suggestion) => setDraft({ name: where[s.cell] ?? '', note: '', lat: s.lat, lng: s.lng, at: s.start, keys: [], with: s.with.map((p) => p.id) });
  const dismiss = (s: Suggestion) => api.post('/v1/visited-suggestions/dismiss', { lat: s.lat, lng: s.lng }).then(tips.refetch).catch(() => {});
  const photo = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 6, quality: 1 });
    if (!r.assets?.length || !draft) return;
    setBusy(true);
    try {
      const keys: string[] = [];
      for (const a of r.assets) keys.push(await uploadMedia((await preparePhoto(a.uri, a.width, a.height)).uri, 'image/jpeg', 'post'));
      setDraft((d) => d && { ...d, keys: [...d.keys, ...keys].slice(0, 8) });
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not add the photo');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (!draft?.name.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const body = { name: draft.name.trim(), note: draft.note.trim(), lat: draft.lat, lng: draft.lng, media_keys: draft.keys, with: draft.with, visited_at: draft.at };
      await (draft.id ? api.patch(`/v1/visited/${draft.id}`, body) : api.post('/v1/visited', body));
      setDraft(null);
      list.refetch();
      tips.refetch();
    } catch (e) {
      setErr(e instanceof Error ? friendly(e.message) : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  const remove = (v: Visit) =>
    Alert.alert('Remove this place?', 'It is removed from your journal.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => api.del(`/v1/visited/${v.id}`).then(list.refetch).catch(() => {}) },
    ]);

  return (
    <ScreenFrame title="Places you've been" subtitle="Your journal of trips and spots" refreshing={list.loading} onRefresh={() => { list.refetch(); tips.refetch(); }}>
      {tips.data?.map((s) => (
        <Card key={s.cell} style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Illustration kind="visit" size={56} />
            <View style={{ flex: 1 }}>
              <Text style={[type.h2, { color: t.text }]}>{s.together ? 'You went somewhere together' : 'Add this to your places?'}</Text>
              <Text style={[type.small, { color: t.textDim }]} numberOfLines={2}>{where[s.cell] ?? 'A spot you stayed at'} · {dayLabel(new Date(s.start))} · {s.minutes} min{s.with.length ? ` · with ${s.with.map((p) => p.display_name.split(' ')[0]).join(', ')}` : ''}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Add it" variant="accent" size="md" style={{ flex: 1 }} onPress={() => accept(s)} />
            <Button title="Not this one" variant="soft" size="md" style={{ flex: 1 }} onPress={() => void dismiss(s)} />
          </View>
        </Card>
      ))}
      {list.data?.length === 0 && !tips.data?.length ? (
        <View style={{ alignItems: 'center', gap: 8, paddingVertical: 30 }}>
          <Illustration kind="visit" size={140} />
          <Text style={[type.title, { color: t.text }]}>Your places journal</Text>
          <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>Keep the places you have been, with photos and who was there. Within suggests spots where you stayed a while.</Text>
        </View>
      ) : null}
      {list.data?.map((v) => (
        <Pressable key={v.id} onPress={() => setDraft({ id: v.id, name: v.name, note: v.note, lat: v.lat, lng: v.lng, at: v.visited_at, keys: v.media_keys, with: v.with.map((p) => p.id) })} onLongPress={() => remove(v)} delayLongPress={500}>
          <Card style={{ gap: 10, padding: 0, overflow: 'hidden' }}>
            {v.media_keys.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                {v.media_keys.map((k) => <RemoteImage key={k} imageKey={k} ratio={1.2} style={{ width: 240, marginRight: 2 }} />)}
              </ScrollView>
            ) : null}
            <View style={{ padding: 14, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name="location" size={18} color={t.accent} />
                <Text style={[type.h2, { color: t.text, flex: 1 }]} numberOfLines={1}>{v.name}</Text>
                <Text style={[type.small, { color: t.textDim }]}>{dayLabel(new Date(v.visited_at))}</Text>
              </View>
              {v.note ? <Text style={[type.body, { color: t.textDim }]} numberOfLines={3}>{v.note}</Text> : null}
              {v.with.length ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 }}>
                  {v.with.slice(0, 5).map((p) => <Avatar key={p.id} name={p.display_name} avatarKey={p.avatar_key} size={24} />)}
                  <Text style={[type.small, { color: t.textDim }]}>with {v.with.map((p) => p.display_name.split(' ')[0]).join(', ')}</Text>
                </View>
              ) : null}
            </View>
          </Card>
        </Pressable>
      ))}
      <Sheet visible={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit place' : 'Add to your places'}>
        {draft ? (
          <View style={{ gap: 12, paddingHorizontal: 18, paddingBottom: 14 }}>
            <TextField label="Where was it?" icon="location-outline" value={draft.name} onChangeText={(v) => setDraft({ ...draft, name: v })} placeholder="Name of the place" />
            <TextField label="Note (optional)" value={draft.note} onChangeText={(v) => setDraft({ ...draft, note: v })} multiline placeholder="What made it special?" />
            <Text style={[type.small, { color: t.textDim }]}>{dayLabel(new Date(draft.at))}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {draft.keys.map((k) => <RemoteImage key={k} imageKey={k} ratio={1} style={{ width: 84, borderRadius: 12 }} />)}
              <Pressable onPress={() => void photo()} accessibilityLabel="Add photos" style={{ width: 84, height: 84, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name="images-outline" size={24} color={t.accent} />
              </Pressable>
            </ScrollView>
            {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
            <Button title="Save" variant="accent" loading={busy} disabled={!draft.name.trim()} onPress={() => void save()} />
            {draft.id ? <Button title="Remove from my places" variant="ghost" onPress={() => { const v = list.data?.find((x) => x.id === draft.id); setDraft(null); if (v) remove(v); }} /> : null}
          </View>
        ) : null}
      </Sheet>
    </ScreenFrame>
  );
}
