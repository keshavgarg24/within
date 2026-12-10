import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Sheet } from '@/components/chat/Sheet';
import { giveFloor, hangUp, raiseHand, setMuted, setSpeaker, useCall, type CallPerson } from '@/lib/call/engine';
import { useChats } from '@/lib/chat/store';
import { clockTime, roomTitle } from '@/lib/chat/text';

const MODE = { call: 'Voice call', voiceroom: 'Voice room', broadcast: 'Live' } as const;

export default function CallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useChats((s) => s.me);
  const { call, status, muted, speaker, hand, canSpeak, since, speaking } = useCall();
  const room = useChats((s) => (call ? s.rooms[call.room_id] : undefined));
  const [, tick] = useState(0);
  const [person, setPerson] = useState<CallPerson | null>(null);

  useEffect(() => {
    const i = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(i);
  }, []);
  useEffect(() => {
    if (!call && status === 'idle') router.back();
  }, [call, status]);

  if (!call) return <View style={{ flex: 1, backgroundColor: '#17101A' }} />;
  const here = call.people.filter((p) => p.state === 'joined' || p.state === 'ringing');
  const speakers = here.filter((p) => p.can_speak);
  const listeners = here.filter((p) => !p.can_speak);
  const host = room?.mine.role === 'admin' || call.created_by === me;
  const line = status === 'reconnecting' ? 'Reconnecting…' : status === 'connecting' ? 'Connecting…' : since ? clockTime((Date.now() - since) / 1000) : call.mode === 'call' ? 'Ringing…' : 'Waiting for others';
  const member = (id: string) => room?.members.find((m) => m.id === id);

  const tile = (p: CallPerson, size: number) => {
    const talking = speaking.includes(p.id);
    return (
      <Pressable key={p.id} onPress={host && p.id !== me && room?.kind !== 'dm' ? () => setPerson(p) : undefined} style={{ width: size + 26, alignItems: 'center', gap: 6, opacity: p.state === 'ringing' ? 0.5 : 1 }}>
        <View style={{ padding: 3, borderRadius: size, borderWidth: 3, borderColor: talking ? '#43C28A' : 'transparent' }}>
          <Avatar name={p.name} avatarKey={member(p.id)?.avatar_key} size={size} />
        </View>
        <Text numberOfLines={1} style={{ color: '#fff', fontSize: 13 }}>{p.id === me ? 'You' : p.name.split(' ')[0]}</Text>
        <View style={{ flexDirection: 'row', gap: 4, height: 16 }}>
          {p.muted && p.can_speak ? <Ionicons name="mic-off" size={14} color="#ffffffaa" /> : null}
          {p.hand ? <Text style={{ fontSize: 13 }}>✋</Text> : null}
        </View>
      </Pressable>
    );
  };

  const button = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, on?: boolean, color?: string) => (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Pressable onPress={onPress} accessibilityLabel={label} accessibilityState={{ selected: on }} style={{ width: 62, height: 62, borderRadius: 31, backgroundColor: color ?? (on ? '#fff' : '#ffffff22'), alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={27} color={on && !color ? '#17101A' : '#fff'} />
      </Pressable>
      <Text style={{ color: '#ffffffcc', fontSize: 12 }}>{label}</Text>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: '#17101A', paddingTop: insets.top, paddingBottom: insets.bottom + 18 }}>
      <Pressable onPress={() => router.back()} accessibilityLabel="Keep the call and go back" hitSlop={12} style={{ padding: 16 }}>
        <Ionicons name="chevron-down" size={28} color="#fff" />
      </Pressable>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text style={{ color: '#fff', fontSize: 24, fontWeight: '700' }}>{room ? roomTitle(room, me) : MODE[call.mode]}</Text>
        <Text style={{ color: '#ffffffaa', fontSize: 15 }}>{MODE[call.mode]} · {line}</Text>
      </View>
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: 16, gap: 22 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 14 }}>
          {speakers.map((p) => tile(p, speakers.length > 4 ? 68 : 104))}
        </View>
        {listeners.length ? (
          <>
            <Text style={{ color: '#ffffff88' }}>{listeners.length} listening</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>{listeners.map((p) => tile(p, 44))}</View>
          </>
        ) : null}
      </ScrollView>
      <View style={{ flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'flex-start' }}>
        {canSpeak ? button(muted ? 'mic-off' : 'mic', muted ? 'Unmute' : 'Mute', () => setMuted(!muted), muted) : button('hand-left-outline', hand ? 'Lower hand' : 'Raise hand', () => raiseHand(!hand), hand)}
        {button('volume-high', 'Speaker', () => setSpeaker(!speaker), speaker)}
        {button('call', 'Leave', () => void hangUp(), false, '#E0394E')}
      </View>
      <Sheet
        visible={!!person}
        onClose={() => setPerson(null)}
        title={person?.name}
        items={person ? [{ label: person.can_speak ? 'Move to listeners' : 'Let them speak', icon: person.can_speak ? 'mic-off-outline' : 'mic-outline', onPress: () => void giveFloor(person.id, !person.can_speak).catch(() => {}) }] : []}
      />
    </View>
  );
}
