import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, useMediaUrl } from '@/components/Avatar';
import { api } from '@/lib/api';
import type { StoryGroup } from '@/types';

export default function StoryViewer() {
  const { uid } = useLocalSearchParams<{ uid: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [group, setGroup] = useState<StoryGroup | null>(null);
  const [i, setI] = useState(0);

  useEffect(() => {
    api.get<StoryGroup[]>('/v1/stories').then((gs) => {
      const g = gs.find((x) => x.user.id === uid) ?? null;
      setGroup(g);
      const firstUnseen = g?.stories.findIndex((s) => !s.viewed) ?? 0;
      setI(firstUnseen > 0 ? firstUnseen : 0);
    });
  }, [uid]);

  const story = group?.stories[i];
  const url = useMediaUrl(story?.media_key);

  useEffect(() => {
    if (!story) return;
    api.post(`/v1/stories/${story.id}/view`).catch(() => {});
    const timer = setTimeout(() => next(), 5500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story?.id]);

  const next = () => (group && i < group.stories.length - 1 ? setI(i + 1) : router.back());
  const prev = () => (i > 0 ? setI(i - 1) : router.back());

  if (!group || !story) return <View style={{ flex: 1, backgroundColor: '#000' }} />;
  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      {url ? <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="contain" /> : null}
      <View style={{ position: 'absolute', top: insets.top + 8, left: 12, right: 12, gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {group.stories.map((s, k) => (
            <View key={s.id} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: k <= i ? '#fff' : '#ffffff55' }} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Avatar name={group.user.display_name} avatarKey={group.user.avatar_key} size={34} />
          <Text style={{ color: '#fff', fontWeight: '700', flex: 1 }}>{group.user.display_name}</Text>
          <Pressable onPress={() => router.back()} hitSlop={12}><Text style={{ color: '#fff', fontSize: 26 }}>×</Text></Pressable>
        </View>
      </View>
      {story.caption ? <Text style={{ position: 'absolute', bottom: insets.bottom + 40, alignSelf: 'center', color: '#fff', fontSize: 18, fontWeight: '600', textAlign: 'center', paddingHorizontal: 24 }}>{story.caption}</Text> : null}
      <View style={{ ...({ position: 'absolute', top: 120, bottom: 0, left: 0, right: 0, flexDirection: 'row' } as const) }}>
        <Pressable style={{ flex: 1 }} onPress={prev} />
        <Pressable style={{ flex: 2 }} onPress={next} />
      </View>
    </View>
  );
}
