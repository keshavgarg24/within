import { Ionicons } from '@expo/vector-icons';
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import { forwardRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { KeyboardChatScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Backdrop } from '@/components/chat/Backdrop';
import { Bubble, type BubbleActions } from '@/components/chat/Bubble';
import { ChatAvatar } from '@/components/chat/ChatAvatar';
import { Composer } from '@/components/chat/Composer';
import { Picker } from '@/components/chat/Picker';
import { SecurityLine } from '@/components/chat/Security';
import { TypingBubble } from '@/components/chat/Typing';
import { Sheet, type SheetItem } from '@/components/chat/Sheet';
import { stopPlayback } from '@/components/chat/VoiceNote';
import { api } from '@/lib/api';
import { messagesById, roomMessages, searchMessages } from '@/lib/chat/db';
import { unlock } from '@/lib/chat/lock';
import { discardFile, localMedia, openOnce } from '@/lib/chat/media';
import { discard, DOWNGRADE, editMessage, extFor, loadOlder, markRead, retry, scheduleMessage, sendDraft, syncChats, toggleStar, useChats } from '@/lib/chat/store';
import { gifUrl, previewText, roomTitle, tickFor } from '@/lib/chat/text';
import { toggleMessageLock, useCaptureGuard, usePrivacy } from '@/lib/privacy/store';
import type { ChatMessage, Draft } from '@/lib/chat/types';
import { startCall } from '@/lib/call/engine';
import { mayShow } from '@/lib/decoy';
import { ago, clock, dayLabel } from '@/lib/format';
import { useUi } from '@/store/ui';
import { useTheme } from '@/theme';

const QUICK = ['❤️', '😂', '😮', '😢', '🙏', '👍'];

/**
 * The message list's scroll view. It moves with the keyboard on the UI thread, so the newest messages stay in view
 * while the keyboard opens and closes (instead of being covered, or jumping after the fact).
 */
const ChatScroll = forwardRef<any, any>(function ChatScroll(props, ref) {
  return <KeyboardChatScrollView ref={ref} keyboardLiftBehavior="always" {...props} />;
});

export default function ChatRoomScreen() {
  const { id, at } = useLocalSearchParams<{ id: string; at?: string }>();
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useChats((s) => s.me);
  const room = useChats((s) => s.rooms[id]);
  const version = useChats((s) => s.version[id] ?? 0);
  const activity = useChats((s) => s.activity[id]);
  const starred = useChats((s) => s.starred);
  const lockedMessages = usePrivacy((s) => s.lockedMessages);
  const guardAll = usePrivacy((s) => s.screenshots === 'chats');
  useCaptureGuard(`chat:${id}`, guardAll || !!(room?.mine.look as { secure?: boolean } | undefined)?.secure);
  const [revealed, setRevealed] = useState<number[]>([]); // locked messages opened during this visit
  const [messages, setMessages] = useState<ChatMessage[]>([]); // oldest first
  const [limit, setLimit] = useState(60);
  const [topic, setTopic] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [menuFor, setMenuFor] = useState<ChatMessage | null>(null);
  const [emojiFor, setEmojiFor] = useState<ChatMessage | null>(null);
  const [infoFor, setInfoFor] = useState<ChatMessage | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [viewer, setViewer] = useState<{ uri: string; video: boolean; once?: boolean } | null>(null);
  useEffect(() => () => { if (viewer?.once) discardFile(viewer.uri); }, [viewer]);
  const [query, setQuery] = useState<string | null>(null);
  const [hits, setHits] = useState<ChatMessage[]>([]);
  const [highlight, setHighlight] = useState(0);
  const [pinned, setPinned] = useState<ChatMessage[]>([]);
  const [online, setOnline] = useState<{ online: boolean; last_seen: string | null } | null>(null);
  const [callSheet, setCallSheet] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const list = useRef<FlashListRef<ChatMessage>>(null);
  const loadingOlder = useRef(false);

  const other = room?.kind === 'dm' ? room.members.find((m) => m.id !== me) : undefined;

  // a locked chat asks for Face ID or the passcode before showing anything
  useEffect(() => {
    if (!room) return;
    // a hidden chat reached from a notification or a link needs the same check as the hidden folder
    const key = room.mine.hidden ? 'hidden' : room.mine.locked ? `chat:${id}` : null;
    if (!key) return setOpen(true);
    unlock(key, room.mine.hidden ? 'Open hidden chat' : 'Open locked chat').then((ok) => (ok ? setOpen(true) : router.back()));
  }, [id, room?.mine.locked, room?.mine.hidden]);

  const reload = useCallback(async () => {
    const rows = await roomMessages(id, limit, topic);
    setMessages(rows.reverse());
  }, [id, limit, topic]);
  useEffect(() => {
    if (open) reload().catch(() => {});
  }, [open, reload, version]);

  useEffect(() => {
    useUi.getState().setActiveRoom(id);
    syncChats().catch(() => {});
    return () => {
      useUi.getState().setActiveRoom(null);
      stopPlayback();
    };
  }, [id]);

  const newest = messages.length ? messages[messages.length - 1]! : undefined;
  // Opening or closing the keyboard keeps the newest message in view when that is where the reader was, and
  // messages that arrive while reading older ones are counted on the jump button instead of pulling the list away.
  const bottom = useRef(true);
  bottom.current = atBottom;
  const [fresh, setFresh] = useState(0);
  const lastSeen = useRef<number | string | undefined>(undefined);
  useEffect(() => {
    const key = newest?.client_id ?? newest?.id;
    if (key === lastSeen.current) return;
    const first = lastSeen.current === undefined;
    lastSeen.current = key;
    if (!first && !bottom.current && newest && newest.sender_id !== me) setFresh((n) => n + 1);
  }, [newest?.client_id, newest?.id]);
  useEffect(() => { if (atBottom) setFresh(0); }, [atBottom]);
  useEffect(() => {
    if (open && newest?.id && atBottom) markRead(id, newest.id);
  }, [open, newest?.id, atBottom]);

  useEffect(() => {
    if (!other) return;
    const load = () => api.get<{ online: boolean; last_seen: string | null }>(`/v1/users/${other.id}/presence`).then(setOnline).catch(() => {});
    load();
    const i = setInterval(load, 30_000);
    return () => clearInterval(i);
  }, [other?.id]);

  useEffect(() => {
    messagesById(room?.pins ?? []).then(setPinned).catch(() => {});
  }, [room?.pins.join(','), version]);

  const jump = useCallback(
    async (target: number) => {
      const index = messages.findIndex((m) => m.id === target);
      if (index >= 0) {
        list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.4 });
        setHighlight(target);
        setTimeout(() => setHighlight(0), 1600);
      } else if (limit < 2000 && messages[0]) {
        await loadOlder(id, messages[0].id).catch(() => false);
        setLimit((l) => l + 200);
      }
    },
    [messages, limit, id],
  );
  useEffect(() => {
    if (at && messages.length) void jump(Number(at));
  }, [at, messages.length > 0]);

  const older = async () => {
    if (loadingOlder.current || !messages.length) return;
    loadingOlder.current = true;
    try {
      if (messages.length >= limit) setLimit((l) => l + 60);
      else if (await loadOlder(id, messages.find((m) => m.id)?.id ?? 0)) setLimit((l) => l + 60);
    } catch {
      /* offline: what is on the phone stays */
    } finally {
      loadingOlder.current = false;
    }
  };

  const send = async (d: Draft) => {
    setReplyTo(null);
    await sendDraft(id, d);
    if (newest?.id) markRead(id, newest.id, true);
    list.current?.scrollToEnd({ animated: true });
  };

  const react = async (m: ChatMessage, emoji: string) => {
    const mine = m.reactions.find((r) => r.user_id === me)?.emoji;
    await (mine === emoji ? api.del(`/v1/messages/${m.id}/reaction`) : api.put(`/v1/messages/${m.id}/reaction`, { emoji })).catch(() => {});
  };

  const openMedia = async (m: ChatMessage) => {
    try {
      if (m.kind === 'snap') {
        if (m.sender_id === me || m.viewed || !m.media_key) return;
        setViewer({ uri: await openOnce(m.media_key), video: false, once: true });
        await api.post(`/v1/messages/${m.id}/viewed`);
        return syncChats();
      }
      if (m.kind === 'location') {
        if (m.meta.live?.until && Date.parse(m.meta.live.until) > Date.now()) return router.push(`/live?room=${id}`);
        const where = m.body.replace(/\s/g, '');
        return Linking.openURL(Platform.OS === 'ios' ? `maps://?q=${where}` : `geo:${where}?q=${where}`);
      }
      if (m.kind === 'contact' && m.meta.contact) return router.push(`/profile/${m.meta.contact.user_id}`);
      if (m.kind === 'call') return setCallSheet(true);
      const gif = gifUrl(m);
      if (gif) return setViewer({ uri: gif, video: false });
      if (m.kind !== 'image' && m.kind !== 'video' && m.kind !== 'file') return;
      const uri = m.local_uri ?? (await localMedia(m.media_key!, extFor(m.meta.mime ?? (m.kind === 'video' ? 'video/mp4' : 'image/jpeg'))));
      if (m.kind === 'file') {
        if (room?.members.find((x) => x.id === m.sender_id)?.no_save) return Alert.alert('Not allowed', 'The sender does not allow their files to be saved.');
        return Sharing.shareAsync(uri, { mimeType: m.meta.mime });
      }
      setViewer({ uri, video: m.kind === 'video' });
    } catch {
      Alert.alert('Could not open', m.kind === 'snap' ? 'Snaps can only be opened once.' : 'Check your connection and try again.');
    }
  };

  const toggle = (m: ChatMessage) => m.id && setSelected((s) => (s.includes(m.id) ? s.filter((x) => x !== m.id) : [...s, m.id]));

  const isLocked = (m: ChatMessage) => lockedMessages.includes(m.id) && !revealed.includes(m.id);

  // a stable object, so bubbles only re-render when their own message changes
  const handlers = useRef<BubbleActions>(null!);
  handlers.current = {
    open: (m) => {
      if (selected.length) return void toggle(m);
      if (isLocked(m)) return void unlock(`message:${m.id}`, 'Open locked message').then((ok) => ok && setRevealed((r) => [...r, m.id]));
      if (m.state === 'failed') {
        return Alert.alert('Not sent', m.error ?? '', [
          { text: 'Delete', style: 'destructive', onPress: () => void discard(m) },
          { text: 'Try again', onPress: () => void retry(m) },
        ]);
      }
      void openMedia(m);
    },
    menu: (m) => {
      if (selected.length) return void toggle(m);
      if (!isLocked(m)) return setMenuFor(m);
      void unlock(`message:${m.id}`, 'Open locked message').then((ok) => ok && (setRevealed((r) => [...r, m.id]), setMenuFor(m)));
    },
    reply: (m) => setReplyTo(m),
    jump: (target) => void jump(target),
    vote: (m, options) => void api.put(`/v1/messages/${m.id}/vote`, { options }).then(() => syncChats()).catch((e) => Alert.alert('Could not vote', e.message)),
    played: (m) => {
      if (m.sender_id !== me && m.id && !m.viewed) api.post(`/v1/messages/${m.id}/viewed`).catch(() => {});
    },
  };
  const actions = useMemo<BubbleActions>(
    () => ({
      open: (m) => handlers.current.open(m),
      menu: (m) => handlers.current.menu(m),
      reply: (m) => handlers.current.reply(m),
      jump: (x) => handlers.current.jump(x),
      vote: (m, o) => handlers.current.vote(m, o),
      played: (m) => handlers.current.played(m),
    }),
    [],
  );

  if (!room || !open || !mayShow(id)) return <View style={{ flex: 1, backgroundColor: t.bg }} />;

  const typing = Object.entries(activity ?? {});
  const subtitle = typing.length
    ? room.kind === 'dm'
      ? typing[0]![1].kind === 'recording' ? 'recording audio…' : 'typing…'
      : `${typing.map(([u]) => room.members.find((m) => m.id === u)?.name.split(' ')[0]).join(', ')} ${typing[0]![1].kind === 'recording' ? 'recording…' : 'typing…'}`
    : room.kind === 'dm'
      ? online?.online ? 'online' : online?.last_seen ? `last seen ${ago(online.last_seen)}` : 'tap for info'
      : room.members.map((m) => (m.id === me ? 'You' : m.name.split(' ')[0])).join(', ');

  const dark = t.scheme === 'dark';
  const wallpaperName = room.mine.look.wallpaper;
  const copyable = (m: ChatMessage) => !!m.body && !room.members.find((x) => x.id === m.sender_id)?.no_copy;
  const forwardable = (m: ChatMessage) => !m.view_once && m.kind !== 'call' && m.kind !== 'system' && !room.members.find((x) => x.id === m.sender_id)?.no_forward;

  const menuItems = (m: ChatMessage): SheetItem[] => {
    const mine = m.sender_id === me;
    const admin = room.kind === 'group' && room.mine.role === 'admin';
    if (m.deleted || !m.id) return [{ label: 'Delete for me', icon: 'trash-outline', danger: true, onPress: () => (m.id ? api.del(`/v1/messages/${m.id}?for=me`).then(() => syncChats()) : discard(m)) }];
    const editable = mine && m.kind === 'text' && Date.now() - Date.parse(m.created_at) < 15 * 60_000;
    return [
      { label: 'Reply', icon: 'arrow-undo-outline', onPress: () => setReplyTo(m) },
      ...(forwardable(m) ? [{ label: 'Forward', icon: 'arrow-redo-outline', onPress: () => router.push(`/chat/forward?ids=${m.id}`) } as SheetItem] : []),
      ...(copyable(m) ? [{ label: 'Copy', icon: 'copy-outline', onPress: () => void Clipboard.setStringAsync(m.body) } as SheetItem] : []),
      ...(editable ? [{ label: 'Edit', icon: 'create-outline', onPress: () => setEditing(m) } as SheetItem] : []),
      { label: starred.has(m.id) ? 'Unstar' : 'Star', icon: starred.has(m.id) ? 'star' : 'star-outline', onPress: () => void toggleStar(m.id) },
      {
        label: room.pins.includes(m.id) ? 'Unpin' : 'Pin for 7 days',
        icon: 'pin-outline',
        onPress: () => void (room.pins.includes(m.id) ? api.del(`/v1/messages/${m.id}/pin`) : api.put(`/v1/messages/${m.id}/pin`, { hours: 168 })).then(() => syncChats()).catch((e) => Alert.alert('Could not pin', e.message)),
      },
      ...(m.kind === 'sticker' && m.media_key ? [{ label: 'Save sticker', icon: 'pricetag-outline', onPress: () => void api.post('/v1/stickers', { key: m.media_key }) } as SheetItem] : []),
      { label: lockedMessages.includes(m.id) ? 'Remove message lock' : 'Lock this message', icon: 'lock-closed-outline', onPress: () => { toggleMessageLock(m.id); setRevealed((r) => r.filter((x) => x !== m.id)); } },
      ...(mine ? [{ label: 'Info', icon: 'information-circle-outline', onPress: () => setInfoFor(m) } as SheetItem] : []),
      { label: 'Select', icon: 'checkmark-circle-outline', onPress: () => setSelected([m.id]) },
      { label: 'Delete for me', icon: 'trash-outline', danger: true, onPress: () => void api.del(`/v1/messages/${m.id}?for=me`).then(() => syncChats()) },
      ...(mine || admin ? [{ label: 'Delete for everyone', icon: 'trash', danger: true, onPress: () => void api.del(`/v1/messages/${m.id}`).then(() => syncChats()).catch((e) => Alert.alert('Could not delete', e.message)) } as SheetItem] : []),
      ...(!mine ? [{ label: 'Report', icon: 'flag-outline', danger: true, onPress: () => void api.post('/v1/reports', { kind: 'message', target_user: m.sender_id, target_ref: String(m.id), reason: 'Inappropriate message', details: m.meta.sealed ? m.body.slice(0, 900) : '' }).then(() => Alert.alert('Thanks', 'We will take a look.')) } as SheetItem] : []),
    ];
  };

  const call = (mode: 'call' | 'voiceroom' | 'broadcast') => {
    startCall(id, mode).then(() => router.push('/call')).catch((e) => Alert.alert('Could not call', e.message));
  };

  const headerIcon = (name: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, color = t.text) => (
    <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label} style={{ padding: 5 }}>
      <Ionicons name={name} size={22} color={color} />
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <Backdrop room={id} name={wallpaperName} version={useChats.getState().version[id] ?? 0} />
      <View style={{ paddingTop: insets.top, backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.border }}>
        {selected.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 12 }}>
            {headerIcon('close', 'Stop selecting', () => setSelected([]))}
            <Text style={{ flex: 1, color: t.text, fontSize: 17, fontWeight: '700' }}>{selected.length} selected</Text>
            {headerIcon('star-outline', 'Star', () => { selected.forEach((s) => !starred.has(s) && void toggleStar(s)); setSelected([]); })}
            {headerIcon('arrow-redo-outline', 'Forward', () => { router.push(`/chat/forward?ids=${selected.join(',')}`); setSelected([]); })}
            {headerIcon('trash-outline', 'Delete for me', () => { void Promise.all(selected.map((s) => api.del(`/v1/messages/${s}?for=me`))).then(() => syncChats()); setSelected([]); }, t.danger)}
          </View>
        ) : query !== null ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 }}>
            {headerIcon('arrow-back', 'Close search', () => { setQuery(null); setHits([]); })}
            <TextInput autoFocus value={query} onChangeText={(v) => { setQuery(v); searchMessages(v, id).then((h) => setHits(h.filter((x) => !lockedMessages.includes(x.id)))).catch(() => {}); }} placeholder="Search this chat" placeholderTextColor={t.textDim} style={{ flex: 1, color: t.text, fontSize: 17 }} />
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 6 }}>
            {headerIcon('chevron-back', 'Back', () => router.back())}
            <Pressable onPress={() => router.push(`/chat/info?id=${id}`)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <ChatAvatar room={room} me={me} size={38} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>{roomTitle(room, me)}</Text>
                <Text numberOfLines={1} style={{ color: typing.length ? t.accent : t.textDim, fontSize: 12 }}>{subtitle}</Text>
              </View>
            </Pressable>
            {headerIcon('call-outline', 'Call', () => (room.kind === 'dm' ? call('call') : setCallSheet(true)))}
            {headerIcon('search', 'Search', () => setQuery(''))}
          </View>
        )}
        {room.topics.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 10, paddingBottom: 8 }}>
            {[{ id: null as string | null, name: 'All', emoji: '' }, ...room.topics].map((x) => (
              <Pressable key={x.id ?? 'all'} onPress={() => setTopic(x.id)} style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10, backgroundColor: topic === x.id ? t.primary : t.primarySoft }}>
                <Text style={{ color: topic === x.id ? '#fff' : t.text, fontSize: 13, fontWeight: '600' }}>{x.emoji ? `${x.emoji} ` : '# '}{x.name}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}
        {pinned.length && query === null ? (
          <Pressable onPress={() => void jump(pinned[0]!.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 7, borderTopWidth: 1, borderTopColor: t.border }}>
            <Ionicons name="pin" size={14} color={t.accent} />
            <Text numberOfLines={1} style={{ flex: 1, color: t.text, fontSize: 13 }}>{lockedMessages.includes(pinned[0]!.id) ? 'Locked message' : previewText(pinned[0]!)}</Text>
            {pinned.length > 1 ? <Text style={{ color: t.textDim, fontSize: 12 }}>{pinned.length}</Text> : null}
          </Pressable>
        ) : null}
        {room.call_id ? (
          <Pressable onPress={() => call('call')} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 9, justifyContent: 'center', backgroundColor: t.success }}>
            <Ionicons name="call" size={15} color="#fff" />
            <Text style={{ color: '#fff', fontWeight: '700' }}>A call is going on · Join</Text>
          </Pressable>
        ) : null}
      </View>

      <View style={{ flex: 1 }}>
        <SecurityLine room={room} me={me} />
        {query !== null && hits.length ? (
          <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: t.surface }}>
            {hits.map((h) => (
              <Pressable key={h.client_id ?? h.id} onPress={() => { setQuery(null); setHits([]); void jump(h.id); }} style={{ padding: 14, borderBottomWidth: 1, borderBottomColor: t.border }}>
                <Text style={{ color: t.textDim, fontSize: 12 }}>{room.members.find((m) => m.id === h.sender_id)?.name} · {dayLabel(new Date(h.created_at))} {clock(h.created_at)}</Text>
                <Text numberOfLines={2} style={{ color: t.text }}>{previewText(h)}</Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : (
          <FlashList
            ref={list}
            renderScrollComponent={ChatScroll}
            data={messages}
            keyExtractor={(m) => m.client_id ?? `s${m.id}`}
            getItemType={(m) => m.kind}
            extraData={[room, starred, selected, highlight, lockedMessages, revealed]}
            maintainVisibleContentPosition={{ startRenderingFromBottom: true, autoscrollToBottomThreshold: 0.15 }}
            onStartReached={older}
            onStartReachedThreshold={0.4}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            onScroll={(e) => {
              const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
              setAtBottom(contentSize.height - contentOffset.y - layoutMeasurement.height < 140);
            }}
            contentContainerStyle={{ paddingVertical: 8 }}
            ListFooterComponent={
              typing.length ? (
                <TypingBubble recording={typing[0]![1].kind === 'recording'} names={room.kind === 'dm' ? [] : typing.map(([u]) => room.members.find((m) => m.id === u)?.name.split(' ')[0] ?? 'Someone')} />
              ) : null
            }
            renderItem={({ item: m, index }) => {
              const prev = messages[index - 1];
              const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
              return (
                <View>
                  {newDay ? (
                    <Text style={{ alignSelf: 'center', marginVertical: 8, fontSize: 12, fontWeight: '600', color: t.textDim, backgroundColor: t.surface, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, overflow: 'hidden' }}>{dayLabel(new Date(m.created_at))}</Text>
                  ) : null}
                  <Bubble
                    message={m}
                    room={room}
                    me={me}
                    tick={m.sender_id === me && m.kind !== 'call' ? tickFor(m, room, me) : null}
                    first={newDay || prev?.sender_id !== m.sender_id || prev?.kind === 'system'}
                    starred={starred.has(m.id)}
                    highlighted={highlight === m.id}
                    selected={selected.includes(m.id)}
                    selecting={selected.length > 0}
                    locked={isLocked(m)}
                    quoteLocked={!!m.reply_to && lockedMessages.includes(m.reply_to) && !revealed.includes(m.reply_to)}
                    actions={actions}
                  />
                </View>
              );
            }}
          />
        )}
        {!atBottom && query === null ? (
          <KeyboardStickyView style={{ position: 'absolute', right: 12, bottom: 10 }}>
          <Pressable onPress={() => list.current?.scrollToEnd({ animated: true })} accessibilityLabel="Jump to newest" style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: t.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: t.border }}>
            <Ionicons name="chevron-down" size={20} color={t.text} />
            {fresh > 0 ? <View style={{ position: 'absolute', top: -7, right: -4, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{fresh > 99 ? '99+' : fresh}</Text></View> : null}
          </Pressable>
          </KeyboardStickyView>
        ) : null}
      </View>

      <KeyboardStickyView>
      <Composer
        room={room}
        me={me}
        topic={topic}
        replyTo={replyTo}
        editing={editing}
        onCancelContext={() => { setReplyTo(null); setEditing(null); }}
        onSend={(d) => void send(d)}
        onSchedule={(d, when) => {
          setReplyTo(null);
          const later = (allowPlain: boolean) =>
            scheduleMessage(id, d, when, allowPlain)
              .then(() => Alert.alert('Scheduled', `It will be sent ${when.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}.`))
              .catch((e) => {
                if (e.message !== DOWNGRADE) return Alert.alert('Could not schedule', e.message);
                Alert.alert('Not encrypted', 'Someone here has no encryption keys. Schedule it without end-to-end encryption?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Schedule anyway', onPress: () => void later(true) }]);
              });
          void later(false);
        }}
        onEdit={(m, body) => {
          setEditing(null);
          editMessage(m, body).catch((e) => Alert.alert('Could not edit', e.message));
        }}
      />
      </KeyboardStickyView>

      <Sheet visible={!!menuFor} onClose={() => setMenuFor(null)} items={menuFor ? menuItems(menuFor) : []}>
        {menuFor && !menuFor.deleted && menuFor.id ? (
          <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 10, paddingBottom: 10 }}>
            {QUICK.map((e) => (
              <Pressable key={e} onPress={() => { void react(menuFor, e); setMenuFor(null); }} accessibilityLabel={`React ${e}`}>
                <Text style={{ fontSize: 31 }}>{e}</Text>
              </Pressable>
            ))}
            <Pressable onPress={() => { setEmojiFor(menuFor); setMenuFor(null); }} accessibilityLabel="More reactions" style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="add" size={22} color={t.text} />
            </Pressable>
          </View>
        ) : null}
      </Sheet>
      <Sheet visible={!!emojiFor} onClose={() => setEmojiFor(null)}>
        <Picker height={340} emojiOnly onEmoji={(e) => { if (emojiFor) void react(emojiFor, e); setEmojiFor(null); }} />
      </Sheet>
      <Sheet visible={!!infoFor} onClose={() => setInfoFor(null)} title="Message info">
        {infoFor
          ? room.members.filter((m) => m.id !== me).map((m) => (
              <View key={m.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 10 }}>
                <Text style={{ color: t.text, fontSize: 16 }}>{m.name}</Text>
                <Text style={{ color: m.read >= infoFor.id ? '#2F9BE0' : t.textDim }}>{m.read >= infoFor.id ? 'Read' : m.delivered >= infoFor.id ? 'Delivered' : 'Not yet'}</Text>
              </View>
            ))
          : null}
      </Sheet>
      <Sheet
        visible={callSheet}
        onClose={() => setCallSheet(false)}
        items={
          room.kind === 'dm'
            ? [{ label: 'Voice call', icon: 'call-outline', onPress: () => call('call') }]
            : [
                ...(room.members.length <= 32 ? [{ label: 'Call the group', detail: 'Rings everyone', icon: 'call-outline', onPress: () => call('call') } as SheetItem] : []),
                { label: 'Open a voice room', detail: 'Drop in and out, no ringing', icon: 'mic-outline', onPress: () => call('voiceroom') },
                ...(room.mine.role === 'admin' ? [{ label: 'Go live', detail: 'You talk, everyone listens', icon: 'radio-outline', onPress: () => call('broadcast') } as SheetItem] : []),
              ]
        }
      />

      <Modal visible={!!viewer} transparent animationType="fade" onRequestClose={() => setViewer(null)} statusBarTranslucent navigationBarTranslucent>
        <View style={{ flex: 1, backgroundColor: '#000', justifyContent: 'center' }}>
          {viewer?.video ? <Video uri={viewer.uri} /> : viewer ? <Image source={{ uri: viewer.uri }} style={{ width: '100%', height: '84%' }} contentFit="contain" /> : null}
          <Pressable onPress={() => setViewer(null)} accessibilityLabel="Close" style={{ position: 'absolute', top: insets.top + 6, left: 12, padding: 8 }}>
            <Ionicons name="close" size={28} color="#fff" />
          </Pressable>
        </View>
      </Modal>
    </View>
  );
}

function Video({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (p) => p.play());
  return <VideoView player={player} style={{ width: '100%', height: '84%' }} contentFit="contain" nativeControls />;
}
