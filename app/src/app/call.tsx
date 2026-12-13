import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar } from '@/components/Avatar';
import { Sheet } from '@/components/chat/Sheet';
import { giveFloor, hangUp, raiseHand, setMuted, setSpeaker, useCall, type CallPerson } from '@/lib/call/engine';
import { useChats } from '@/lib/chat/store';
import { clockTime, roomTitle } from '@/lib/chat/text';

/** Three bars that show how good the connection is, with a short word, so a bad line is explained and not guessed. */
function Signal({ quality, rtt, loss }: { quality: 'unknown' | 'good' | 'fair' | 'poor'; rtt: number; loss: number }) {
  if (quality === 'unknown') return null;
  const n = quality === 'good' ? 3 : quality === 'fair' ? 2 : 1;
  const color = quality === 'good' ? '#43C28A' : quality === 'fair' ? '#F2B134' : '#E0394E';
  return (
    <View accessible accessibilityLabel={`Connection ${quality}, ${rtt} milliseconds, ${loss} percent lost`} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
        {[1, 2, 3].map((i) => <View key={i} style={{ width: 4, height: 5 + i * 4, borderRadius: 2, backgroundColor: i <= n ? color : '#ffffff33' }} />)}
      </View>
      <Text style={{ color: '#ffffffb3', fontSize: 12.5, fontVariant: ['tabular-nums'] }}>{rtt ? `${rtt} ms` : ''}{loss > 0.5 ? ` · ${loss}% lost` : ''}</Text>
    </View>
  );
}

const MODE = { call: 'Voice call', voiceroom: 'Voice room', broadcast: 'Live' } as const;

export default function CallScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const me = useChats((s) => s.me);
  const { call, status, muted, speaker, hand, canSpeak, since, speaking, quality, rtt, loss } = useCall();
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

  const alone = call.mode === 'call' && room?.kind === 'dm';
  const other = alone ? here.find((p) => p.id !== me) ?? speakers[0] : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: '#2A0F1A' }}>
      <LinearGradient colors={['#6e2540', '#3b1427', '#17101A']} locations={[0, 0.55, 1]} style={{ position: 'absolute', inset: 0 }} />
      <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom + 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingTop: 4 }}>
          <Pressable onPress={() => router.back()} accessibilityLabel="Keep the call and go back" hitSlop={12} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-down" size={24} color="#fff" />
          </Pressable>
          <Text style={{ flex: 1, textAlign: 'center', color: '#ffffffb3', fontSize: 13, fontWeight: '600', marginRight: 40 }}>{MODE[call.mode]}</Text>
        </View>

        {alone && other ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 }}>
            <View style={{ padding: 8, borderRadius: 100, borderWidth: 4, borderColor: speaking.includes(other.id) ? '#43C28A' : '#ffffff22' }}>
              <Avatar name={other.name} avatarKey={member(other.id)?.avatar_key} size={150} />
            </View>
            <Text style={{ color: '#fff', fontSize: 30, fontWeight: '800', letterSpacing: -0.4 }}>{room ? roomTitle(room, me) : other.name}</Text>
            <Text style={{ color: status === 'reconnecting' ? '#F2B134' : '#ffffffb3', fontSize: 17, fontVariant: ['tabular-nums'] }}>{line}</Text>
            <Signal quality={status === 'connected' ? quality : 'unknown'} rtt={rtt} loss={loss} />
          </View>
        ) : (
          <>
            <View style={{ alignItems: 'center', gap: 4, paddingTop: 10 }}>
              <Text style={{ color: '#fff', fontSize: 26, fontWeight: '800' }}>{room ? roomTitle(room, me) : MODE[call.mode]}</Text>
              <Text style={{ color: status === 'reconnecting' ? '#F2B134' : '#ffffffb3', fontSize: 15, fontVariant: ['tabular-nums'] }}>{line}</Text>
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
          </>
        )}

        {status === 'connected' && quality === 'poor' ? <Text style={{ alignSelf: 'center', marginBottom: 12, marginHorizontal: 24, color: '#F2B134', textAlign: 'center', fontSize: 14 }}>Weak connection. Within lowers the audio quality to keep the call going.</Text> : null}
        <View style={{ marginHorizontal: 24, paddingVertical: 16, borderRadius: 34, backgroundColor: '#ffffff17', borderWidth: 1, borderColor: '#ffffff1f', flexDirection: 'row', justifyContent: 'space-evenly', alignItems: 'flex-start' }}>
          {canSpeak ? button(muted ? 'mic-off' : 'mic', muted ? 'Unmute' : 'Mute', () => setMuted(!muted), muted) : button('hand-left-outline', hand ? 'Lower hand' : 'Raise hand', () => raiseHand(!hand), hand)}
          {button(speaker ? 'volume-high' : 'ear-outline', speaker ? 'Speaker' : 'Earpiece', () => setSpeaker(!speaker), speaker)}
          {button('call', 'Leave', () => void hangUp(), false, '#E0394E')}
        </View>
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
