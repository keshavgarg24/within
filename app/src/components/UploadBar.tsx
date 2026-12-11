import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUploads } from '@/store/uploads';
import { shadow, useTheme, z } from '@/theme';

const WORDS: Record<string, string> = { avatar: 'profile photo', post: 'photo', story: 'story', chat: 'media', snap: 'snap' };

/** A small pill at the top while anything is uploading: what, and how far along. */
export function UploadBar() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const items = useUploads((s) => s.items);
  if (!items.length) return null;
  const first = items[0]!;
  const pct = Math.round(first.progress * 100);
  const more = items.length > 1 ? ` · ${items.length - 1} more` : '';
  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(220)} layout={LinearTransition} pointerEvents="none" style={{ position: 'absolute', top: insets.top + 6, alignSelf: 'center', zIndex: 70 }}>
      <View style={[{ minWidth: z(190), borderRadius: 18, backgroundColor: t.scheme === 'dark' ? '#24242cf5' : '#fffffff5', borderWidth: 1, borderColor: t.border, paddingHorizontal: 14, paddingVertical: 9, gap: 6 }, shadow]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Ionicons name="cloud-upload-outline" size={z(16)} color={t.accent} />
          <Text style={{ color: t.text, fontSize: z(13), fontWeight: '700' }}>Uploading {WORDS[first.label] ?? 'file'}{more}</Text>
          <Text style={{ color: t.textDim, fontSize: z(12), marginLeft: 'auto', fontVariant: ['tabular-nums'] }}>{pct}%</Text>
        </View>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: t.border, overflow: 'hidden' }}>
          <View style={{ width: `${Math.max(4, pct)}%`, height: 4, borderRadius: 2, backgroundColor: t.accent }} />
        </View>
      </View>
    </Animated.View>
  );
}
