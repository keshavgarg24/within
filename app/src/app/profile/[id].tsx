import { useLocalSearchParams, useRouter } from 'expo-router';
import { Alert, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Card, Empty, Group, ListSkeleton, Row, SectionTitle } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { type, useTheme } from '@/theme';
import type { Post } from '@/types';

type Profile = {
  user: { id: string; username: string; display_name: string; avatar_key: string | null; bio?: string; status?: string; status_emoji?: string };
  friend_state: 'none' | 'friends' | 'pending_in' | 'pending_out';
  shared_circle: boolean;
  me: boolean;
  friends_count?: number;
  posts_count?: number;
  shared_circles?: { id: string; name: string; emoji: string }[];
};

export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const q = useQuery(() => api.get<Profile>(`/v1/users/${id}/profile`), [id]);
  const p = q.data;
  const posts = useQuery(() => api.get<Post[]>(`/v1/users/${id}/posts`), [id]);
  const { width } = useWindowDimensions();
  const tile = (width - 32 - 4) / 3;
  const act = (fn: () => Promise<unknown>) => fn().then(q.refetch).catch((e) => Alert.alert('Could not do that', e instanceof Error ? e.message : 'Try again.'));

  const block = () =>
    Alert.alert(`Block ${p?.user.display_name}?`, 'They cannot message you or see your location. You will not see theirs.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => act(() => api.post('/v1/blocks', { user_id: id }).then(() => router.back())) },
    ]);
  const report = () =>
    Alert.alert('Report this person?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Report', style: 'destructive', onPress: () => api.post('/v1/reports', { kind: 'user', target_user: id, reason: 'Reported from profile' }).then(() => Alert.alert('Thanks', 'We will review it.')).catch(() => {}) },
    ]);
  const message = async () => {
    const r = await api.post<{ id: string }>('/v1/rooms', { kind: 'dm', user_ids: [id] });
    router.push(`/chat/${r.id}`);
  };

  return (
    <ScreenFrame title="Profile" refreshing={q.loading} onRefresh={q.refetch}>
      {q.loading && !p ? <ListSkeleton rows={3} /> : null}
      {p ? (
        <>
          <Card style={{ alignItems: 'center', gap: 6, paddingVertical: 24 }}>
            <Avatar name={p.user.display_name} avatarKey={p.user.avatar_key} size={96} />
            <Text style={[type.title, { color: t.text }]}>{p.user.display_name}</Text>
            <Text style={[type.small, { color: t.textDim }]}>@{p.user.username}</Text>
            {p.user.status ? <Text style={[type.body, { color: t.text }]}>{p.user.status_emoji ?? ''} {p.user.status}</Text> : null}
            {p.user.bio ? <Text style={[type.body, { color: t.textDim, textAlign: 'center' }]}>{p.user.bio}</Text> : null}
            {p.friends_count !== undefined ? (
              <View style={{ flexDirection: 'row', gap: 28, marginTop: 8 }}>
                <Text style={[type.small, { color: t.textDim }]}><Text style={{ color: t.text, fontWeight: '800' }}>{p.friends_count}</Text> friends</Text>
                <Text style={[type.small, { color: t.textDim }]}><Text style={{ color: t.text, fontWeight: '800' }}>{p.posts_count}</Text> posts</Text>
              </View>
            ) : null}
          </Card>
          {!p.me ? (
            <View style={{ gap: 10 }}>
              {p.friend_state === 'none' ? <Button title="Add friend" icon="person-add" variant="accent" onPress={() => act(() => api.post('/v1/friends', { user_id: id }))} /> : null}
              {p.friend_state === 'pending_out' ? <Button title="Request sent" variant="soft" disabled onPress={() => {}} /> : null}
              {p.friend_state === 'pending_in' ? <Button title="Accept request" variant="accent" onPress={() => act(() => api.post(`/v1/friends/${id}/accept`))} /> : null}
              {p.friend_state === 'friends' || p.shared_circle ? <Button title="Message" icon="chatbubble" variant={p.friend_state === 'none' ? 'soft' : 'accent'} onPress={message} /> : null}
              {p.shared_circle ? <Button title="See on map" icon="location" variant="soft" onPress={() => router.push(`/member/${id}`)} /> : null}
            </View>
          ) : null}
          {p.me ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button title="Edit profile" variant="soft" size="md" style={{ flex: 1 }} onPress={() => router.push('/edit-profile')} />
              <Button title="New post" variant="accent" size="md" style={{ flex: 1 }} onPress={() => router.push('/compose')} />
            </View>
          ) : null}
          {posts.data?.length ? (
            <>
              <SectionTitle>Photos</SectionTitle>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}>
                {posts.data.map((x) => (
                  <Pressable key={x.id} onPress={() => router.push(`/post/${x.id}`)} accessibilityLabel={x.caption || 'Photo'} style={{ width: tile, height: tile, backgroundColor: t.surfaceAlt, overflow: 'hidden', justifyContent: 'center' }}>
                    {x.media_keys[0] ? <RemoteImage imageKey={x.media_keys[0]} ratio={1} style={{ width: tile }} /> : <Text numberOfLines={4} style={[type.small, { color: t.text, padding: 8 }]}>{x.caption}</Text>}
                  </Pressable>
                ))}
              </View>
            </>
          ) : p.me && posts.data ? (
            <Empty art="feed" title="No photos yet" body="Share your first one with your people." />
          ) : null}
          {p.shared_circles?.length ? (
            <>
              <SectionTitle>Spaces you share</SectionTitle>
              <Group>{p.shared_circles.map((c) => <Row key={c.id} title={`${c.emoji} ${c.name}`} onPress={() => router.push(`/circle/${c.id}`)} />)}</Group>
            </>
          ) : null}
          {!p.me ? (
            <Group>
              {p.friend_state === 'friends' ? <Row icon="person-remove" title="Remove friend" onPress={() => act(() => api.del(`/v1/friends/${id}`))} /> : null}
              <Row icon="flag" title="Report" danger onPress={report} />
              <Row icon="ban" title="Block" danger onPress={block} />
            </Group>
          ) : null}
        </>
      ) : null}
    </ScreenFrame>
  );
}
