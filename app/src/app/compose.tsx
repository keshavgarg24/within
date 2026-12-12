import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Segmented } from '@/components/ui';
import { api, uploadMedia } from '@/lib/api';
import { preparePhoto } from '@/lib/chat/media';
import { radius, useTheme, z } from '@/theme';

const MAX_PHOTOS = 10;

export default function Compose() {
  const t = useTheme();
  const router = useRouter();
  const [caption, setCaption] = useState('');
  const [photos, setPhotos] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [visibility, setVisibility] = useState<'connections' | 'private'>('connections');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const pick = async (camera = false) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return setErr('Allow the camera in Settings to take photos.');
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsMultipleSelection: !camera, selectionLimit: MAX_PHOTOS - photos.length };
    const r = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    if (r.assets) setPhotos((p) => [...p, ...r.assets].slice(0, MAX_PHOTOS));
  };

  const [step, setStep] = useState('');
  const post = async () => {
    setBusy(true);
    setErr(null);
    try {
      // all the pictures are resized and sent at the same time, so ten photos take about as long as one
      let done = 0;
      setStep(photos.length > 1 ? `Uploading ${photos.length} photos` : 'Uploading');
      const media_keys = await Promise.all(
        photos.map(async (a) => {
          const small = await preparePhoto(a.uri, a.width, a.height);
          const key = await uploadMedia(small.uri, 'image/jpeg', 'post');
          done += 1;
          setStep(photos.length > 1 ? `Uploaded ${done} of ${photos.length}` : 'Uploading');
          return key;
        }),
      );
      setStep('Posting');
      await api.post('/v1/posts', { caption: caption.trim(), media_keys, visibility });
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not post');
    } finally {
      setBusy(false);
    }
  };

  const tile = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityLabel={label} style={{ width: z(112), height: z(140), borderRadius: radius.md, backgroundColor: t.surface, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.border, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
      <Ionicons name={icon} size={z(26)} color={t.accent} />
      <Text style={{ color: t.textDim, fontSize: z(13) }}>{label}</Text>
    </Pressable>
  );

  return (
    <ScreenFrame title="New post" modal keyboard footer={<Button title={busy && step ? step : 'Post'} variant="accent" onPress={post} loading={busy} disabled={!photos.length && !caption.trim()} />}>
      <TextInput value={caption} onChangeText={setCaption} placeholder="What's happening?" placeholderTextColor={t.textDim} multiline maxLength={2000} accessibilityLabel="Caption" style={{ minHeight: z(96), color: t.text, fontSize: z(18), textAlignVertical: 'top' }} />
      <Text style={{ alignSelf: 'flex-end', color: caption.length > 1800 ? t.danger : t.textDim, fontSize: z(12) }}>{caption.length}/2000{photos.length ? ` · ${photos.length} photo${photos.length === 1 ? '' : 's'}` : ''}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {photos.map((a, i) => (
          <View key={a.uri}>
            <Image source={{ uri: a.uri }} style={{ width: z(112), height: z(140), borderRadius: radius.md }} contentFit="cover" />
            <Pressable onPress={() => setPhotos(photos.filter((_, j) => j !== i))} accessibilityLabel="Remove photo" hitSlop={8} style={{ position: 'absolute', top: 5, right: 5, width: 24, height: 24, borderRadius: 12, backgroundColor: '#000000a0', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="close" size={15} color="#fff" />
            </Pressable>
          </View>
        ))}
        {photos.length < MAX_PHOTOS ? tile('images-outline', 'Photos', () => void pick()) : null}
        {photos.length < MAX_PHOTOS ? tile('camera-outline', 'Camera', () => void pick(true)) : null}
      </ScrollView>
      <Segmented<'connections' | 'private'> options={[{ id: 'connections', label: 'Friends and spaces' }, { id: 'private', label: 'Only me' }]} value={visibility} onChange={setVisibility} />
      {err ? <Text style={{ color: t.danger }}>{err}</Text> : null}
    </ScreenFrame>
  );
}
