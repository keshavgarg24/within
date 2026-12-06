import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { Header } from '@/components/Screen';
import { api, uploadMedia } from '@/lib/api';
import { clock } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { useUi } from '@/store/ui';
import { radius, space, type, useTheme } from '@/theme';
import type { Message, Room } from '@/types';

export default function ChatRoom() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const people = usePeople();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState<string | null>(null);
  const [title, setTitle] = useState('Chat');
  const lastTyping = useRef(0);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const [list, rooms] = await Promise.all([api.get<Message[]>(`/v1/rooms/${id}/messages`), api.get<Room[]>('/v1/rooms')]);
    setMessages(list); // newest first (the list is inverted)
    const r = rooms.find((x) => x.id === id);
    if (r) setTitle(r.kind === 'dm' ? people.name(r.members.find((m) => m !== me.id) ?? '') : r.name || 'Group');
    if (list[0]) api.post(`/v1/rooms/${id}/read`, { message_id: list[0].id }).catch(() => {});
  }, [id, me.id, people]);

  useEffect(() => {
    useUi.getState().setActiveRoom(id);
    people.load().then(load);
    const offs = [
      realtime.on('open', load),
      realtime.on('msg', (d: Message, f) => {
        if (d.room_id !== id) return;
        setMessages((cur) => (cur.some((m) => m.id === d.id || (d.client_id && m.client_id === d.client_id)) ? cur : [d, ...cur]));
        if (f.u !== me.id) api.post(`/v1/rooms/${id}/read`, { message_id: d.id }).catch(() => {});
      }),
      realtime.on('ack', (d: { client_id: string; id: number }) =>
        setMessages((cur) => cur.map((m) => (m.client_id === d.client_id ? { ...m, id: d.id } : m))),
      ),
      realtime.on('typing', (d: { room_id: string }, f) => {
        if (d.room_id !== id || f.u === me.id) return;
        setTyping(people.name(f.u ?? ''));
        if (typingTimer.current) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(null), 3000);
      }),
      realtime.on('msg_deleted', (d: { message_id: number }) => setMessages((cur) => cur.filter((m) => m.id !== d.message_id))),
    ];
    return () => {
      useUi.getState().setActiveRoom(null);
      offs.forEach((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = async (m: { body?: string; kind?: Message['kind']; media_key?: string }) => {
    const client_id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: Message = {
      id: -Date.now(),
      room_id: id,
      sender_id: me.id,
      body: m.body ?? '',
      media_key: m.media_key ?? null,
      kind: m.kind ?? 'text',
      view_once: false,
      viewed: false,
      reply_to: null,
      client_id,
      created_at: new Date().toISOString(),
      expires_at: null,
      reactions: [],
    };
    setMessages((cur) => [optimistic, ...cur]);
    const payload = { room_id: id, client_id, body: m.body ?? '', kind: m.kind ?? 'text', media_key: m.media_key };
    if (!realtime.send('msg', payload)) {
      try {
        const saved = await api.post<Message>(`/v1/rooms/${id}/messages`, payload);
        setMessages((cur) => cur.map((x) => (x.client_id === client_id ? saved : x)));
      } catch {
        setMessages((cur) => cur.filter((x) => x.client_id !== client_id));
      }
    }
  };

  const sendText = () => {
    const body = text.trim();
    if (!body) return;
    setText('');
    send({ body });
  };

  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    const key = await uploadMedia(a.uri, a.mimeType ?? 'image/jpeg', 'chat');
    send({ kind: 'image', media_key: key });
  };

  const onChange = (v: string) => {
    setText(v);
    if (Date.now() - lastTyping.current > 2500) {
      lastTyping.current = Date.now();
      realtime.send('typing', { room_id: id });
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ paddingTop: insets.top, borderBottomWidth: 1, borderBottomColor: t.border }}>
        <Header title={title} back />
        {typing ? <Text style={[type.small, { color: t.accent, paddingHorizontal: space.lg, paddingBottom: 6 }]}>{typing} is typing…</Text> : null}
      </View>
      <FlatList
        inverted
        data={messages}
        keyExtractor={(m) => m.client_id ?? String(m.id)}
        contentContainerStyle={{ padding: space.md, gap: 6 }}
        renderItem={({ item: m, index }) => {
          const mine = m.sender_id === me.id;
          const prev = messages[index + 1]; // older neighbour
          const showName = !mine && prev?.sender_id !== m.sender_id;
          return (
            <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '80%' }}>
              {showName ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2, marginTop: 6 }}>
                  <Avatar name={people.name(m.sender_id)} avatarKey={people.byId[m.sender_id]?.avatar_key} size={20} />
                  <Text style={[type.tiny, { color: t.textDim }]}>{people.name(m.sender_id)}</Text>
                </View>
              ) : null}
              <View style={{ backgroundColor: mine ? t.primary : t.surface, borderRadius: 20, borderBottomRightRadius: mine ? 6 : 20, borderBottomLeftRadius: mine ? 20 : 6, borderWidth: mine ? 0 : 1, borderColor: t.border, overflow: 'hidden', opacity: m.id < 0 ? 0.6 : 1 }}>
                {m.media_key && (m.kind === 'image' || m.kind === 'snap') ? <RemoteImage imageKey={m.media_key} ratio={0.8} style={{ width: 220 }} /> : null}
                {m.body ? <Text style={{ color: mine ? '#fff' : t.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 9 }}>{m.body}</Text> : null}
              </View>
              <Text style={[type.tiny, { color: t.textDim, alignSelf: mine ? 'flex-end' : 'flex-start', marginTop: 2, marginHorizontal: 4 }]}>{clock(m.created_at)}</Text>
            </View>
          );
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space.md, paddingBottom: Math.max(insets.bottom, space.md), borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.surface }}>
        <Pressable onPress={pickPhoto} accessibilityLabel="Send a photo" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="image-outline" size={22} color={t.accent} />
        </Pressable>
        <TextInput
          value={text}
          onChangeText={onChange}
          placeholder="Message"
          placeholderTextColor={t.textDim}
          multiline
          style={{ flex: 1, maxHeight: 120, minHeight: 44, borderRadius: 22, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, backgroundColor: t.bg, color: t.text, fontSize: 16, borderWidth: 1, borderColor: t.border }}
        />
        <Pressable onPress={sendText} disabled={!text.trim()} accessibilityLabel="Send" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center', opacity: text.trim() ? 1 : 0.45 }}>
          <Ionicons name="arrow-up" size={22} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}
