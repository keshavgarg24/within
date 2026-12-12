import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import { useAuth } from '@/store/auth';
import { radius, type, useTheme } from '@/theme';
import type { Comment } from '@/types';

/** The comments of one post in a sheet that rises over the feed, so reading and replying never leaves the feed. */
export function CommentsSheet({ postId, visible, onClose, onCount }: { postId: number; visible: boolean; onClose(): void; onCount?(n: number): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me);
  const [list, setList] = useState<Comment[] | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!visible) return;
    api.get<Comment[]>(`/v1/posts/${postId}/comments`).then((c) => { setList(c); onCount?.(c.length); }).catch(() => setList([]));
  }, [visible, postId]);

  const send = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      const made = await api.post<Comment>(`/v1/posts/${postId}/comments`, { body: text });
      const next = [...(list ?? []), made?.id ? made : ({ id: Date.now(), post_id: postId, author: me as never, body: text, created_at: new Date().toISOString() } as Comment)];
      setList(next);
      onCount?.(next.length);
      setBody('');
    } catch {
      Alert.alert('Could not send', 'Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };
  const remove = (c: Comment) =>
    Alert.alert('Delete comment?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => api.del(`/v1/comments/${c.id}`).then(() => { const next = (list ?? []).filter((x) => x.id !== c.id); setList(next); onCount?.(next.length); }).catch(() => {}) },
    ]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={{ flex: 1, backgroundColor: t.overlay }} onPress={onClose} accessibilityLabel="Close comments" />
        <View style={{ height: '72%', backgroundColor: t.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingBottom: insets.bottom + 6 }}>
          <View style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: t.border, marginTop: 8 }} />
          <Text style={[type.h2, { color: t.text, textAlign: 'center', paddingVertical: 10 }]}>Comments</Text>
          <View style={{ height: 1, backgroundColor: t.border }} />
          {list === null ? <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} /> : null}
          {list?.length === 0 ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <Text style={[type.h2, { color: t.text }]}>No comments yet</Text>
              <Text style={[type.small, { color: t.textDim }]}>Start the conversation.</Text>
            </View>
          ) : null}
          {list?.length ? (
            <FlatList
              data={list}
              keyExtractor={(c) => String(c.id)}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ padding: 16, gap: 16 }}
              renderItem={({ item: c }) => (
                <Pressable onLongPress={() => c.author?.id === me?.id && remove(c)} delayLongPress={450} style={{ flexDirection: 'row', gap: 11, alignItems: 'flex-start' }}>
                  <Avatar name={c.author?.display_name ?? '?'} avatarKey={c.author?.avatar_key} size={34} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ color: t.text, fontSize: 14.5, lineHeight: 20 }}>
                      <Text style={{ fontWeight: '800' }}>{c.author?.display_name} </Text>
                      {c.body}
                    </Text>
                    <Text style={{ color: t.textDim, fontSize: 12 }}>{ago(c.created_at)}</Text>
                  </View>
                </Pressable>
              )}
            />
          ) : null}
          <View style={{ height: 1, backgroundColor: t.border }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 10 }}>
            <Avatar name={me?.display_name ?? '?'} avatarKey={me?.avatar_key} size={32} />
            <TextInput
              value={body}
              onChangeText={setBody}
              placeholder="Add a comment…"
              placeholderTextColor={t.textDim}
              maxLength={1000}
              multiline
              style={{ flex: 1, maxHeight: 100, color: t.text, fontSize: 15, paddingVertical: 8, paddingHorizontal: 14, borderRadius: 20, backgroundColor: t.bg, borderWidth: 1, borderColor: t.border }}
            />
            <Pressable onPress={send} disabled={!body.trim() || busy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Post comment" style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: body.trim() ? t.accent : t.border, alignItems: 'center', justifyContent: 'center' }}>
              {busy ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="arrow-up" size={20} color="#fff" />}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
