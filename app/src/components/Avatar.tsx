import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { localMedia } from '@/lib/chat/media';
import { BRAND } from '@/theme';

const hues = ['#00A3A3', '#7a4fa3', '#2f7fa8', '#2e8f6b', '#b9772b', '#b24a3a'];
const colorFor = (s: string) => hues[[...s].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length] ?? BRAND;

/** The picture for a media key, downloaded once and then read from the phone (instant, no data used). */
// pictures already fetched in this session are known at once, so a list that scrolls back never flashes empty
const known = new Map<string, string>();

export function useMediaUrl(key: string | null | undefined) {
  const [url, setUrl] = useState<string | null>(key ? known.get(key) ?? null : null);
  useEffect(() => {
    let live = true;
    setUrl(key ? known.get(key) ?? null : null);
    if (key && !known.has(key)) localMedia(key, '.jpg').then((u) => { known.set(key, u); if (live) setUrl(u); }).catch(() => {});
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

/** A picture that shows a soft shimmer until it has arrived, then fades in. It never changes size while it loads. */
export function RemoteImage({ imageKey, style, ratio }: { imageKey: string; style?: object; ratio?: number }) {
  const url = useMediaUrl(imageKey);
  const [shown, setShown] = useState(false);
  const pulse = useSharedValue(0);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(1, { duration: 900 }), -1, true);
  }, []);
  const shimmer = useAnimatedStyle(() => ({ opacity: 0.35 + pulse.value * 0.5 }));
  return (
    <View style={[{ backgroundColor: '#00000012', overflow: 'hidden', aspectRatio: ratio }, style]}>
      {!shown ? <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: '#80808030' }, shimmer]} /> : null}
      {url ? <Image source={{ uri: url }} recyclingKey={imageKey} cachePolicy="disk" onLoad={() => setShown(true)} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={160} /> : null}
    </View>
  );
}
