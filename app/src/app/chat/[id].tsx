import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, FlatList, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, RemoteImage } from '@/components/Avatar';
import { MessageMenu, type MenuAction } from '@/components/chat/MessageMenu';
import { SearchField } from '@/components/ui';
import { api, uploadMedia } from '@/lib/api';
import { useFlag } from '@/store/flags';
import { clock, dayLabel } from '@/lib/format';
import { realtime } from '@/lib/realtime';
import { useAuth } from '@/store/auth';
import { usePeople } from '@/store/people';
import { useUi } from '@/store/ui';
import { radius, space, type, useTheme, BRAND } from '@/theme';
import type { Message, Room } from '@/types';

type RoomInfo = { room: { id: string; kind: Room['kind']; name: string; avatar_key: string | null }; members: { id: string; display_name: string; avatar_key: string | null; role: string }[] };

export default function ChatRoom() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.me)!;
  const people = usePeople();
  const [messages, setMessages] = useState<Message[]>([]); // newest first (the list is inverted)
  const [info, setInfo] = useState<RoomInfo | null>(null);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [menuFor, setMenuFor] = useState<Message | null>(null);
  const [viewer, setViewer] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<{ id: number; sender_id: string; body: string; created_at: string }[]>([]);
  const [disappear, setDisappear] = useState(0); // seconds; 0 = messages stay
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [done, setDone] = useState(false);
  const [seenUpTo, setSeenUpTo] = useState<Record<string, number>>({});
  const snapsOn = useFlag('snaps');
  const lastTyping = useRef(0);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const list = useRef<FlatList<Message>>(null);

  const other = info?.room.kind === 'dm' ? info.members.find((m) => m.id !== me.id) : undefined;
  const title = info ? (info.room.kind === 'dm' ? other?.display_name ?? 'Chat' : info.room.name || 'Group') : 'Chat';

  const load = useCallback(async () => {
    const [msgs, detail] = await Promise.all([api.get<Message[]>(`/v1/rooms/${id}/messages`), api.get<RoomInfo>(`/v1/rooms/${id}`)]);
    setMessages(msgs);
    setInfo(detail);
    setDone(msgs.length < 30);
    if (msgs[0]) api.post(`/v1/rooms/${id}/read`, { message_id: msgs[0].id }).catch(() => {});
  }, [id]);

  const loadOlder = async () => {
    const oldest = messages[messages.length - 1];
    if (done || loadingOlder || !oldest || oldest.id < 0) return;
    setLoadingOlder(true);
    try {
      const older = await api.get<Message[]>(`/v1/rooms/${id}/messages?before=${oldest.id}`);
      setMessages((cur) => [...cur, ...older]);
      setDone(older.length < 30);
    } finally {
      setLoadingOlder(false);
    }
  };

  useEffect(() => {
    useUi.getState().setActiveRoom(id);
    people.load().then(load).catch(() => {});
    const offs = [
      realtime.on('open', () => void load()),
      realtime.on('msg', (d: Message, f) => {
        if (d.room_id !== id) return;
        setMessages((cur) => (cur.some((m) => m.id === d.id || (d.client_id && m.client_id === d.client_id)) ? cur : [d, ...cur]));
        if (f.u !== me.id) api.post(`/v1/rooms/${id}/read`, { message_id: d.id }).catch(() => {});
      }),
      realtime.on('ack', (d: { client_id: string; id: number }) => setMessages((cur) => cur.map((m) => (m.client_id === d.client_id ? { ...m, id: d.id } : m)))),
      realtime.on('typing', (d: { room_id: string }, f) => {
        if (d.room_id !== id || f.u === me.id) return;
        setTyping(people.name(f.u ?? ''));
        if (typingTimer.current) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(null), 3000);
      }),
      realtime.on('msg_deleted', (d: { message_id: number }) => setMessages((cur) => cur.filter((m) => m.id !== d.message_id))),
      realtime.on('msg_edited', (d: { message_id: number; body: string; edited_at: string }) =>
        setMessages((cur) => cur.map((m) => (m.id === d.message_id ? { ...m, body: d.body, edited_at: d.edited_at } : m))),
      ),
      realtime.on('reaction', (d: { message_id: number; emoji: string | null }, f) =>
        setMessages((cur) =>
          cur.map((m) => (m.id === d.message_id ? { ...m, reactions: [...m.reactions.filter((r) => r.user_id !== f.u), ...(d.emoji ? [{ user_id: f.u ?? '', emoji: d.emoji }] : [])] } : m)),
        ),
      ),
      realtime.on('read', (d: { room_id: string; message_id: number }, f) => {
        if (d.room_id === id && f.u) setSeenUpTo((cur) => ({ ...cur, [f.u!]: Math.max(cur[f.u!] ?? 0, d.message_id) }));
      }),
    ];
    return () => {
      useUi.getState().setActiveRoom(null);
      offs.forEach((f) => f());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const send = async (m: { body?: string; kind?: Message['kind']; media_key?: string; view_once?: boolean }) => {
    const client_id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimistic: Message = {
      id: -Date.now(), room_id: id, sender_id: me.id, body: m.body ?? '', media_key: m.media_key ?? null, kind: m.kind ?? 'text', view_once: !!m.view_once, viewed: false,
      reply_to: replyTo?.id ?? null, client_id, created_at: new Date().toISOString(), expires_at: null, reactions: [],
    };
    setMessages((cur) => [optimistic, ...cur]);
    const payload = { room_id: id, client_id, body: m.body ?? '', kind: m.kind ?? 'text', media_key: m.media_key, view_once: m.view_once, reply_to: replyTo?.id, expires_in: disappear || undefined };
    setReplyTo(null);
    if (!realtime.send('msg', payload)) {
      try {
        const saved = await api.post<Message>(`/v1/rooms/${id}/messages`, payload);
        setMessages((cur) => cur.map((x) => (x.client_id === client_id ? saved : x)));
      } catch {
        setMessages((cur) => cur.map((x) => (x.client_id === client_id ? { ...x, id: -1 } : x))); // marked failed
      }
    }
  };

  const submit = async () => {
    const body = text.trim();
    if (!body) return;
    if (editing) {
      const target = editing;
      setText('');
      setEditing(null);
      try {
        await api.patch(`/v1/messages/${target.id}`, { body });
        setMessages((cur) => cur.map((m) => (m.id === target.id ? { ...m, body, edited_at: new Date().toISOString() } : m)));
      } catch (e) {
        Alert.alert('Could not edit', e instanceof Error ? e.message : 'Messages can be edited for 15 minutes.');
      }
      return;
    }
    setText('');
    send({ body });
  };

  const attach = async (source: 'library' | 'camera', snap = false) => {
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
    if (source === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return Alert.alert('Camera is off', 'Allow the camera in Settings to take photos.');
    }
    const r = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    try {
      const key = await uploadMedia(a.uri, a.mimeType ?? 'image/jpeg', snap ? 'snap' : 'chat');
      send({ kind: snap ? 'snap' : 'image', media_key: key, view_once: snap });
    } catch {
      Alert.alert('Upload failed', 'Check your connection and try again.');
    }
  };

  const plus = () => {
    Keyboard.dismiss();
    const items: [string, () => void][] = [
      ['Photo library', () => attach('library')],
      ['Take a photo', () => attach('camera')],
      ...(snapsOn ? ([['Send a snap (view once)', () => attach('camera', true)]] as [string, () => void][]) : []),
      [disappear ? 'Messages stay (turn off timer)' : 'Disappear after 24 hours', () => setDisappear(disappear ? 0 : 86400)],
    ];
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions({ options: [...items.map((i) => i[0]), 'Cancel'], cancelButtonIndex: items.length }, (i) => items[i]?.[1]());
    } else {
      Alert.alert('Add', undefined, [...items.map(([text, onPress]) => ({ text, onPress })), { text: 'Cancel', style: 'cancel' as const }]);
    }
  };

  const onChange = (v: string) => {
    setText(v);
    if (Date.now() - lastTyping.current > 2500) {
      lastTyping.current = Date.now();
      realtime.send('typing', { room_id: id });
    }
  };

  const retry = (m: Message) => {
    setMessages((cur) => cur.filter((x) => x.client_id !== m.client_id));
    send({ body: m.body, kind: m.kind, media_key: m.media_key ?? undefined });
  };

  const menuActions = useMemo<MenuAction[]>(() => {
    const m = menuFor;
    if (!m) return [];
    const mine = m.sender_id === me.id;
    const canEdit = mine && m.kind === 'text' && Date.now() - new Date(m.created_at).getTime() < 15 * 60_000;
    return [
      { id: 'reply', label: 'Reply', icon: 'arrow-undo' },
      ...(m.body ? [{ id: 'copy', label: 'Copy', icon: 'copy-outline' } as MenuAction] : []),
      ...(canEdit ? [{ id: 'edit', label: 'Edit', icon: 'create-outline' } as MenuAction] : []),
      ...(mine ? [{ id: 'delete', label: 'Delete', icon: 'trash-outline', danger: true } as MenuAction] : [{ id: 'report', label: 'Report', icon: 'flag-outline', danger: true } as MenuAction]),
    ];
  }, [menuFor, me.id]);

  const doAction = async (a: string) => {
    const m = menuFor;
    setMenuFor(null);
    if (!m) return;
    if (a === 'reply') setReplyTo(m);
    if (a === 'copy') Clipboard.setStringAsync(m.body).catch(() => {});
    if (a === 'edit') {
      setEditing(m);
      setText(m.body);
    }
    if (a === 'delete') {
      Alert.alert('Delete this message?', 'It is removed for everyone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => api.del(`/v1/messages/${m.id}`).then(() => setMessages((cur) => cur.filter((x) => x.id !== m.id))).catch(() => {}) },
      ]);
    }
    if (a === 'report') {
      api.post('/v1/reports', { kind: 'message', target_user: m.sender_id, target_ref: String(m.id), reason: 'Inappropriate message' }).then(() => Alert.alert('Thanks', 'We will take a look.')).catch(() => {});
    }
  };

  const react = async (emoji: string) => {
    const m = menuFor;
    setMenuFor(null);
    if (!m) return;
    const mineNow = m.reactions.find((r) => r.user_id === me.id)?.emoji;
    try {
      if (mineNow === emoji) await api.del(`/v1/messages/${m.id}/reaction`);
      else await api.put(`/v1/messages/${m.id}/reaction`, { emoji });
    } catch {
      /* the next frame corrects it */
    }
  };

  const search = async (v: string) => {
    setQ(v);
    if (v.trim().length < 2) return setHits([]);
    setHits(await api.get<typeof hits>(`/v1/rooms/${id}/search?q=${encodeURIComponent(v.trim())}`).catch(() => []));
  };

  const openSnap = async (m: Message) => {
    if (!m.media_key) return;
    try {
      const { mediaUrl } = await import('@/lib/api');
      const url = await mediaUrl(m.media_key);
      setViewer(url);
      api.post(`/v1/messages/${m.id}/viewed`).catch(() => {});
      setMessages((cur) => cur.map((x) => (x.id === m.id ? { ...x, viewed: true } : x)));
    } catch {
      Alert.alert('This snap is gone', 'Snaps can only be opened once.');
    }
  };

  const lastMineId = messages.find((m) => m.sender_id === me.id && m.id > 0)?.id;
  const seen = info?.room.kind === 'dm' && other && lastMineId !== undefined && (seenUpTo[other.id] ?? 0) >= lastMineId;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ paddingTop: insets.top, backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.border }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.md, paddingVertical: 8 }}>
          <Pressable onPress={() => router.back()} hitSlop={12} accessibilityLabel="Back">
            <Ionicons name="chevron-back" size={28} color={t.text} />
          </Pressable>
          <Pressable onPress={() => router.push({ pathname: '/chat/info', params: { id } })} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {info?.room.kind === 'dm' ? (
              <Avatar name={title} avatarKey={other?.avatar_key} size={38} />
            ) : (
              <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: t.accentSoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={info?.room.kind === 'circle' ? 'home' : 'people'} size={19} color={t.accent} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={[type.h2, { color: t.text }]}>{title}</Text>
              <Text numberOfLines={1} style={[type.tiny, { color: typing ? t.accent : t.textDim }]}>
                {typing ? `${typing} is typing…` : info && info.room.kind !== 'dm' ? `${info.members.length} people` : 'Tap for details'}
              </Text>
            </View>
          </Pressable>
          <Pressable onPress={() => setSearching((v) => !v)} hitSlop={10} accessibilityLabel="Search messages">
            <Ionicons name="search" size={22} color={t.text} />
          </Pressable>
        </View>
        {searching ? (
          <View style={{ paddingHorizontal: space.md, paddingBottom: 8, gap: 6 }}>
            <SearchField value={q} onChangeText={search} placeholder="Search this chat" autoFocus />
            {hits.map((h) => (
              <Pressable key={h.id} onPress={() => { setSearching(false); setQ(''); setHits([]); }} style={{ paddingVertical: 8 }}>
                <Text style={[type.tiny, { color: t.textDim }]}>{people.name(h.sender_id)} · {dayLabel(new Date(h.created_at))} {clock(h.created_at)}</Text>
                <Text numberOfLines={2} style={[type.body, { color: t.text }]}>{h.body}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      <FlatList
        ref={list}
        inverted
        data={messages}
        keyExtractor={(m) => m.client_id ?? String(m.id)}
        contentContainerStyle={{ padding: space.md, gap: 4 }}
        onEndReached={loadOlder}
        onEndReachedThreshold={0.3}
        ListFooterComponent={loadingOlder ? <ActivityIndicator color={t.accent} style={{ margin: 12 }} /> : undefined}
        ListHeaderComponent={seen ? <Text style={[type.tiny, { color: t.textDim, alignSelf: 'flex-end', marginRight: 6 }]}>Seen</Text> : undefined}
        renderItem={({ item: m, index }) => {
          const mine = m.sender_id === me.id;
          const older = messages[index + 1];
          const showName = !mine && info?.room.kind !== 'dm' && older?.sender_id !== m.sender_id;
          const newDay = !older || new Date(older.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const parent = m.reply_to ? messages.find((x) => x.id === m.reply_to) : null;
          const grouped: Record<string, number> = {};
          m.reactions.forEach((r) => (grouped[r.emoji] = (grouped[r.emoji] ?? 0) + 1));
          const failed = m.id === -1;
          return (
            <View>
              {newDay ? <Text style={[type.tiny, { color: t.textDim, alignSelf: 'center', marginVertical: 10 }]}>{dayLabel(new Date(m.created_at))}</Text> : null}
              <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%' }}>
                {showName ? <Text style={[type.tiny, { color: t.textDim, marginLeft: 8, marginTop: 6, marginBottom: 2 }]}>{people.name(m.sender_id)}</Text> : null}
                <Pressable
                  onLongPress={() => m.id > 0 && setMenuFor(m)}
                  onPress={() => (failed ? retry(m) : m.kind === 'snap' && !mine && !m.viewed ? openSnap(m) : m.media_key && m.kind === 'image' ? mediaOpen(m.media_key, setViewer) : undefined)}
                  delayLongPress={250}
                  style={{ backgroundColor: mine ? BRAND : t.surface, borderRadius: 20, borderBottomRightRadius: mine ? 6 : 20, borderBottomLeftRadius: mine ? 20 : 6, overflow: 'hidden', opacity: m.id < 0 && !failed ? 0.6 : 1 }}
                >
                  {parent ? (
                    <View style={{ margin: 6, marginBottom: 0, padding: 8, borderRadius: 12, backgroundColor: mine ? '#ffffff26' : t.surfaceAlt, borderLeftWidth: 3, borderLeftColor: mine ? '#fff' : t.accent }}>
                      <Text style={[type.tiny, { color: mine ? '#ffffffcc' : t.accent, fontWeight: '800' }]}>{people.name(parent.sender_id)}</Text>
                      <Text numberOfLines={2} style={[type.small, { color: mine ? '#fff' : t.text }]}>{parent.body || (parent.kind === 'image' ? 'Photo' : 'Message')}</Text>
                    </View>
                  ) : null}
                  {m.kind === 'snap' ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 14 }}>
                      <Ionicons name={m.viewed ? 'flame-outline' : 'flame'} size={20} color={mine ? '#fff' : t.accent} />
                      <Text style={{ color: mine ? '#fff' : t.text, fontWeight: '700' }}>{mine ? 'Snap sent' : m.viewed ? 'Snap opened' : 'Tap to view snap'}</Text>
                    </View>
                  ) : m.media_key && m.kind === 'image' ? (
                    <RemoteImage imageKey={m.media_key} ratio={0.8} style={{ width: 230 }} />
                  ) : null}
                  {m.body ? <Text style={{ color: mine ? '#fff' : t.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 9 }}>{m.body}</Text> : null}
                </Pressable>
                {Object.keys(grouped).length ? (
                  <View style={{ flexDirection: 'row', gap: 4, marginTop: -8, alignSelf: mine ? 'flex-end' : 'flex-start', marginHorizontal: 8 }}>
                    {Object.entries(grouped).map(([e, n]) => (
                      <Text key={e} style={{ backgroundColor: t.surface, borderRadius: 12, paddingHorizontal: 7, paddingVertical: 2, fontSize: 13, overflow: 'hidden', borderWidth: 1, borderColor: t.border }}>
                        {e}{n > 1 ? ` ${n}` : ''}
                      </Text>
                    ))}
                  </View>
                ) : null}
                <Text style={[type.tiny, { color: failed ? t.danger : t.textDim, alignSelf: mine ? 'flex-end' : 'flex-start', marginTop: 2, marginHorizontal: 6 }]}>
                  {failed ? 'Not sent. Tap to retry' : `${clock(m.created_at)}${m.edited_at ? ' · edited' : ''}${m.expires_at ? ' · disappears' : ''}`}
                </Text>
              </View>
            </View>
          );
        }}
      />

      {replyTo || editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.lg, paddingVertical: 8, backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border }}>
          <Ionicons name={editing ? 'create' : 'arrow-undo'} size={18} color={t.accent} />
          <View style={{ flex: 1 }}>
            <Text style={[type.tiny, { color: t.accent, fontWeight: '800' }]}>{editing ? 'Editing message' : `Replying to ${people.name(replyTo!.sender_id)}`}</Text>
            <Text numberOfLines={1} style={[type.small, { color: t.textDim }]}>{(editing ?? replyTo)!.body || 'Photo'}</Text>
          </View>
          <Pressable onPress={() => { setReplyTo(null); setEditing(null); setText(''); }} hitSlop={10} accessibilityLabel="Cancel">
            <Ionicons name="close" size={20} color={t.textDim} />
          </Pressable>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space.md, paddingBottom: Math.max(insets.bottom, space.md), borderTopWidth: replyTo || editing ? 0 : 1, borderTopColor: t.border, backgroundColor: t.surface }}>
        <Pressable onPress={plus} accessibilityLabel="Add photo or timer" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: disappear ? t.accentSoft : t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={disappear ? 'timer' : 'add'} size={24} color={disappear ? t.accent : t.text} />
        </Pressable>
        <TextInput
          value={text}
          onChangeText={onChange}
          placeholder={disappear ? 'Disappearing message' : 'Message'}
          placeholderTextColor={t.textDim}
          multiline
          style={{ flex: 1, maxHeight: 120, minHeight: 44, borderRadius: 22, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, backgroundColor: t.bg, color: t.text, fontSize: 16, borderWidth: 1, borderColor: t.border }}
        />
        <Pressable onPress={submit} disabled={!text.trim()} accessibilityLabel="Send" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: BRAND, alignItems: 'center', justifyContent: 'center', opacity: text.trim() ? 1 : 0.45 }}>
          <Ionicons name={editing ? 'checkmark' : 'arrow-up'} size={22} color="#fff" />
        </Pressable>
      </View>

      <MessageMenu visible={!!menuFor} actions={menuActions} onReact={react} onAction={doAction} onClose={() => setMenuFor(null)} />
      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)}>
        <Pressable onPress={() => setViewer(null)} style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center' }} accessibilityLabel="Close photo">
          {viewer ? <ImageFull uri={viewer} /> : null}
        </Pressable>
      </Modal>
    </KeyboardAvoidingView>
  );
}

import { Image } from 'expo-image';
function ImageFull({ uri }: { uri: string }) {
  return <Image source={{ uri }} style={{ width: '100%', height: '82%' }} contentFit="contain" cachePolicy="memory" />;
}

async function mediaOpen(key: string, set: (u: string) => void) {
  const { mediaUrl } = await import('@/lib/api');
  set(await mediaUrl(key));
}

void radius;
