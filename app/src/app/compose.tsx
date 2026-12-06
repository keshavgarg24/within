import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Button, TextField } from '@/components/ui';
import { api, uploadMedia } from '@/lib/api';
import { radius, space, useTheme } from '@/theme';

export default function Compose() {
  const t = useTheme();
  const router = useRouter();
  const [caption, setCaption] = useState('');
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [visibility, setVisibility] = useState<'connections' | 'private'>('connections');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const pick = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (!r.canceled && r.assets[0]) setPhoto(r.assets[0]);
  };

  const post = async () => {
    setBusy(true);
    setErr(null);
    try {
      const media_keys = photo ? [await uploadMedia(photo.uri, photo.mimeType ?? 'image/jpeg', 'post')] : [];
      await api.post('/v1/posts', { caption, media_keys, visibility });
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not post');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="New post">
      <Pressable onPress={pick} style={{ height: 260, borderRadius: radius.lg, backgroundColor: t.surface, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
        {photo ? <Image source={{ uri: photo.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : <Text style={{ color: t.accent, fontWeight: '700' }}>Choose a photo</Text>}
      </Pressable>
      <TextField label="Caption" value={caption} onChangeText={setCaption} multiline style={{ height: 96, paddingTop: 14 }} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['connections', 'private'] as const).map((v) => (
          <Pressable key={v} onPress={() => setVisibility(v)} style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: visibility === v ? t.primary : t.primarySoft }}>
            <Text style={{ color: visibility === v ? t.onPrimary : t.accent, fontWeight: '700' }}>{v === 'connections' ? 'Friends & circles' : 'Only me'}</Text>
          </Pressable>
        ))}
      </View>
      {err ? <Text style={{ color: t.danger }}>{err}</Text> : null}
      <Button title="Post" onPress={post} loading={busy} disabled={!photo && !caption.trim()} style={{ marginTop: space.md }} />
    </Screen>
  );
}
