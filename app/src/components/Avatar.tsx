import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { localMedia } from '@/lib/chat/media';
import { BRAND } from '@/theme';

const hues = ['#00A3A3', '#7a4fa3', '#2f7fa8', '#2e8f6b', '#b9772b', '#b24a3a'];
const colorFor = (s: string) => hues[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length] ?? BRAND;

/** The picture for a media key, downloaded once and then read from the phone (instant, no data used). */
export function useMediaUrl(key: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (key) localMedia(key, '.jpg').then((u) => live && setUrl(u)).catch(() => {});
    return () => {
      live = false;
    };
  }, [key]);
  return url;
}

export function Avatar({ name, avatarKey, size = 44, ring, square, onImage }: { name: string; avatarKey?: string | null; size?: number; ring?: string; square?: boolean; onImage?(): void }) {
  const url = useMediaUrl(avatarKey);
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: square ? size * 0.28 : size / 2,
        backgroundColor: colorFor(name),
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderWidth: ring ? 2.5 : 0,
        borderColor: ring,
      }}
    >
      {url ? (
        <Image source={{ uri: url }} style={{ width: size, height: size }} contentFit="cover" transition={80} onLoad={onImage} />
      ) : (
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.38 }} allowFontScaling={false}>
          {initials}
        </Text>
      )}
    </View>
  );
}

export function RemoteImage({ imageKey, style, ratio }: { imageKey: string; style?: object; ratio?: number }) {
  const url = useMediaUrl(imageKey);
  return (
    <View style={[{ backgroundColor: '#00000010', overflow: 'hidden', aspectRatio: ratio }, style]}>
      {url ? <Image source={{ uri: url }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={100} /> : null}
    </View>
  );
}
