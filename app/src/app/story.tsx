import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Animated, Easing, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, useMediaUrl } from '@/components/Avatar';
import { Sheet } from '@/components/chat/Sheet';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme';
import type { Person, StoryGroup } from '@/types';

const LENGTH = 5500;

/** A story: tap right or left to move, hold to pause. Your own shows who watched, and can be deleted. */
export default function StoryViewer() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const router = useRouter();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me?.id);
  const [group, setGroup] = useState<StoryGroup | null>(null);
  const [i, setI] = useState(0);
  const [viewers, setViewers] = useState<Person[] | null>(null);
  const progress = useRef(new Animated.Value(0)).current;
  const paused = useRef(false);
  const mine = uid === me;

  useEffect(() => {
    api.get<StoryGroup[]>('/v1/stories').then((gs) => {
      const g = gs.find((x) => x.user.id === uid) ?? null;
      setGroup(g);
      const firstUnseen = g?.stories.findIndex((s) => !s.viewed) ?? 0;
      setI(firstUnseen > 0 ? firstUnseen : 0);
    }).catch(() => router.back());
  }, [uid]);

  const story = group?.stories[i];
  const url = useMediaUrl(story?.media_key);
  const count = group?.stories.length ?? 0;

  const next = useCallback(() => (i < count - 1 ? setI(i + 1) : router.back()), [i, count]);
  const prev = () => (i > 0 ? setI(i - 1) : router.back());

  const run = useCallback((from: number) => {
    progress.setValue(from);
    Animated.timing(progress, { toValue: 1, duration: LENGTH * (1 - from), easing: Easing.linear, useNativeDriver: true }).start(({ finished }) => finished && next());
  }, [next]);

  useEffect(() => {
    if (!story || viewers) return;
    api.post(`/v1/stories/${story.id}/view`).catch(() => {});
    run(0);
    return () => progress.stopAnimation();
  }, [story?.id]);

  const hold = () => { paused.current = true; progress.stopAnimation(); };
  const release = () => {
    if (!paused.current) return;
    paused.current = false;
    // @ts-expect-error the current value of an animated number
    run(Math.min(0.98, progress.__getValue()));
  };

  const showViewers = async () => {
    hold();
    if (!story) return;
    setViewers([]);
    setViewers(await api.get<Person[]>(`/v1/stories/${story.id}/views`).catch(() => []));
  };
  const remove = () => {
    hold();
    Alert.alert('Delete this story?', 'It is removed for everyone.', [
      { text: 'Cancel', style: 'cancel', onPress: release },
      {
        text: 'Delete', style: 'destructive',
        onPress: async () => {
          if (!story) return;
          await api.del(`/v1/stories/${story.id}`).catch(() => {});
          const left = group!.stories.filter((s) => s.id !== story.id);
          if (!left.length) return router.back();
          setGroup({ ...group!, stories: left });
          setI(Math.min(i, left.length - 1));
          paused.current = false;
        },
      },
    ]);
  };

  if (!group || !story) return <View style={{ flex: 1, backgroundColor: '#000' }} />;
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {url ? <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="contain" transition={120} /> : null}
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 120, backgroundColor: '#00000040' }} />
      <View style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {group.stories.map((s, k) => (
            <View key={s.id} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: '#ffffff44', overflow: 'hidden' }}>
              {k < i ? <View style={{ flex: 1, backgroundColor: '#fff' }} /> : null}
              {k === i ? <Animated.View style={{ flex: 1, backgroundColor: '#fff', transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-300, 0] }) }] }} /> : null}
            </View>
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Avatar name={group.user.display_name} avatarKey={group.user.avatar_key} size={34} />
          <View style={{ flex: 1 }}>
            <Text style={{ color: '#fff', fontWeight: '700' }}>{group.user.display_name}</Text>
            <Text style={{ color: '#ffffffb0', fontSize: 12 }}>{ago(story.created_at)}</Text>
          </View>
          {mine ? <Pressable onPress={remove} hitSlop={12} accessibilityLabel="Delete story"><Ionicons name="trash-outline" size={22} color="#fff" /></Pressable> : null}
          <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Close"><Ionicons name="close" size={28} color="#fff" /></Pressable>
        </View>
      </View>
      {story.caption ? <Text style={{ position: 'absolute', bottom: insets.bottom + 70, alignSelf: 'center', color: '#fff', fontSize: 18, fontWeight: '600', textAlign: 'center', paddingHorizontal: 24, textShadowColor: '#000a', textShadowRadius: 6 }}>{story.caption}</Text> : null}
      <View style={{ position: 'absolute', top: insets.top + 90, bottom: insets.bottom + 60, left: 0, right: 0, flexDirection: 'row' }}>
        <Pressable style={{ flex: 1 }} onPress={prev} onPressIn={hold} onPressOut={release} delayLongPress={200} />
        <Pressable style={{ flex: 2 }} onPress={next} onPressIn={hold} onPressOut={release} delayLongPress={200} />
      </View>
      {mine ? (
        <Pressable onPress={() => void showViewers()} style={{ position: 'absolute', bottom: insets.bottom + 14, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, height: 40, borderRadius: 20, backgroundColor: '#ffffff26' }}>
          <Ionicons name="eye-outline" size={18} color="#fff" />
          <Text style={{ color: '#fff', fontWeight: '700' }}>Seen by</Text>
        </Pressable>
      ) : null}
      <Sheet visible={viewers !== null} onClose={() => { setViewers(null); release(); }} title="Seen by">
        <View style={{ paddingHorizontal: 18, paddingBottom: 14, gap: 12 }}>
          {viewers?.length === 0 ? <Text style={{ color: t.textDim }}>No one yet.</Text> : null}
          {viewers?.map((p) => (
            <View key={p.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Avatar name={p.display_name} avatarKey={p.avatar_key} size={38} />
              <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>{p.display_name}</Text>
            </View>
          ))}
        </View>
      </Sheet>
    </View>
  );
}
