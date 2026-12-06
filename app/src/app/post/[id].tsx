import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Screen } from '@/components/Screen';
import { Button, Empty, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { space, type, useTheme } from '@/theme';
import type { Comment } from '@/types';

export default function PostComments() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const comments = useQuery(() => api.get<Comment[]>(`/v1/posts/${id}/comments`), [id]);
  const [body, setBody] = useState('');
  const send = async () => {
    await api.post(`/v1/posts/${id}/comments`, { body });
    setBody('');
    comments.refetch();
  };
  return (
    <Screen title="Comments" back refreshing={comments.loading} onRefresh={comments.refetch}>
      {comments.data?.length === 0 ? <Empty icon="chatbubble" title="No comments yet" body="Be the first to say something." /> : null}
      {comments.data?.map((c) => (
        <View key={c.id} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <Avatar name={c.author.display_name} avatarKey={c.author.avatar_key} size={36} />
          <View style={{ flex: 1 }}>
            <Text style={[type.small, { color: t.textDim }]}>{c.author.display_name} · {ago(c.created_at)}</Text>
            <Text style={[type.body, { color: t.text }]}>{c.body}</Text>
          </View>
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', marginTop: space.md }}>
        <View style={{ flex: 1 }}>
          <TextField label="Add a comment" value={body} onChangeText={setBody} />
        </View>
        <Button title="Send" onPress={send} disabled={!body.trim()} style={{ height: 52 }} />
      </View>
    </Screen>
  );
}
