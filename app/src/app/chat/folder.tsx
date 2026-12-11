import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { ChatList, sortRooms } from '@/components/chat/ChatList';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Empty } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { useDecoy } from '@/lib/decoy';
import { revealAll, revealOwn } from '@/lib/e2e';
import { archiveLocked, unlock } from '@/lib/chat/lock';
import { useChats } from '@/lib/chat/store';
import { previewText, roomTitle } from '@/lib/chat/text';
import { usePrivacy } from '@/lib/privacy/store';
import type { ChatMessage, Meta } from '@/lib/chat/types';
import { clock, dayLabel } from '@/lib/format';
import { radius, type, useTheme } from '@/theme';

type Kind = 'archived' | 'hidden' | 'starred' | 'scheduled';
type Scheduled = { id: string; room_id: string; send_at: string; error: string; message: { body?: string; kind?: ChatMessage['kind']; meta?: Meta } };

const TITLES: Record<Kind, string> = { archived: 'Archived', hidden: 'Hidden chats', starred: 'Starred', scheduled: 'Scheduled' };

/** The places chats and messages are filed away: archived, hidden, starred and waiting to be sent. */
export default function Folder() {
  const { kind } = useLocalSearchParams<{ kind: Kind }>();
  const t = useTheme();
  const router = useRouter();
  const me = useChats((s) => s.me);
  const rooms = useChats((s) => s.rooms);
  const last = useChats((s) => s.last);
  const [allowed, setAllowed] = useState(kind !== 'archived' && kind !== 'hidden');
  const starred = useQuery(() => (kind === 'starred' ? api.get<ChatMessage[]>('/v1/chat/starred').then(revealAll) : Promise.resolve([])), [kind]);
  const scheduled = useQuery(() => (kind === 'scheduled' ? api.get<Scheduled[]>('/v1/scheduled') : Promise.resolve([])), [kind]);

  const covered = useDecoy((s) => s.active);
  const scheduledText = (s: Scheduled) => {
    const m = revealOwn({ meta: s.message.meta ?? {}, body: s.message.body ?? '', room_id: s.room_id, sender_id: me, kind: s.message.kind ?? 'text', media_key: null, view_once: false });
    return m.body || m.meta.poll?.question || 'Message';
  };

  useEffect(() => {
    if (kind !== 'archived' && kind !== 'hidden') return;
    (async () => {
      const needed = kind === 'hidden' || (await archiveLocked());
      if (!needed || (await unlock(kind, kind === 'hidden' ? 'Open hidden chats' : 'Open archived chats'))) setAllowed(true);
      else router.back();
    })();
  }, [kind]);

  const filed = sortRooms(Object.values(rooms).filter((r) => (kind === 'hidden' ? r.mine.hidden : r.mine.archived && !r.mine.hidden)), last);
  // text from hidden or locked chats is never listed outside them
  const open = (id: string) => !!rooms[id] && !rooms[id]!.mine.hidden && !rooms[id]!.mine.locked;
  const name = (id: string) => (rooms[id] && !rooms[id]!.mine.hidden ? roomTitle(rooms[id]!, me) : 'a private chat');
  const lockedIds = usePrivacy((s) => s.lockedMessages);
  const stars = (starred.data ?? []).filter((m) => open(m.room_id) && !lockedIds.includes(m.id));
  const card = { backgroundColor: t.surface, borderRadius: radius.md, padding: 14, gap: 4 };

  if (!allowed) return <View style={{ flex: 1, backgroundColor: t.bg }} />;
  if (covered) return <ScreenFrame title={TITLES[kind]}><Empty art="chat" title="Nothing here" body="Long press a chat to file it here." /></ScreenFrame>;

  return (
    <ScreenFrame title={TITLES[kind] ?? 'Chats'}>
      {kind === 'archived' || kind === 'hidden' ? (
        filed.length ? (
          <View style={{ marginHorizontal: -16 }}><ChatList rooms={filed} /></View>
        ) : (
          <Empty art="chat" title="Nothing here" body={kind === 'hidden' ? 'Long press a chat and choose “Hide in the secret folder”.' : 'Long press a chat to archive it.'} />
        )
      ) : null}
      {kind === 'starred'
        ? stars.map((m) => (
            <Pressable key={m.id} onPress={() => router.push(`/chat/${m.room_id}?at=${m.id}`)} style={card}>
              <Text style={[type.tiny, { color: t.textDim }]}>{name(m.room_id)} · {dayLabel(new Date(m.created_at))} {clock(m.created_at)}</Text>
              <Text style={{ color: t.text }}>{previewText(m)}</Text>
            </Pressable>
          ))
        : null}
      {kind === 'starred' && !starred.loading && !stars.length ? <Empty art="chat" title="No starred messages" body="Long press a message and tap Star. Stars in locked and hidden chats stay inside them." /> : null}
      {kind === 'scheduled'
        ? (scheduled.data ?? []).map((s) => (
            <View key={s.id} style={card}>
              <Text style={[type.tiny, { color: t.textDim }]}>To {name(s.room_id)} · {new Date(s.send_at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
              <Text style={{ color: t.text }}>{open(s.room_id) ? scheduledText(s) : 'Message to a locked or hidden chat'}</Text>
              {s.error ? <Text style={{ color: t.danger, fontSize: 12 }}>Not sent: {s.error}</Text> : null}
              <Button title="Cancel this message" variant="soft" size="sm" onPress={() => api.del(`/v1/scheduled/${s.id}`).then(scheduled.refetch).catch((e) => Alert.alert('Could not cancel', e.message))} />
            </View>
          ))
        : null}
      {kind === 'scheduled' && !scheduled.loading && !scheduled.data?.length ? <Empty art="chat" title="Nothing scheduled" body="Long press the send button to send a message later." /> : null}
    </ScreenFrame>
  );
}
