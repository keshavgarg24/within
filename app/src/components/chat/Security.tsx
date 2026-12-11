import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { clearKeyAlert, keyAlert, myIdentity, roomDevices } from '@/lib/e2e';
import { safetyNumber } from '@/lib/e2e/crypto';
import { realtime } from '@/lib/realtime';
import type { ChatRoom } from '@/lib/chat/types';
import { useTheme } from '@/theme';

/** Whether everyone in a chat can receive encrypted messages, and who cannot. */
export function useRoomSecurity(room: ChatRoom | undefined, me: string) {
  const [missing, setMissing] = useState<string[] | null>(null);
  useEffect(() => {
    if (!room) return;
    let live = true;
    const check = () =>
      roomDevices(room.id)
        .then((d) => live && setMissing(Object.entries(d).filter(([u, list]) => u !== me && !list.length).map(([u]) => room.members.find((m) => m.id === u)?.name ?? 'Someone')))
        .catch(() => {});
    check();
    const off = realtime.on('e2e_keys', () => setTimeout(check, 300));
    return () => {
      live = false;
      off();
    };
  }, [room?.id, room?.members.length]);
  return missing;
}

/** The line at the top of a conversation. Quiet when all is well, plain about it when it is not. */
export function SecurityLine({ room, me }: { room: ChatRoom; me: string }) {
  const t = useTheme();
  const missing = useRoomSecurity(room, me);
  const other = room.kind === 'dm' ? room.members.find((m) => m.id !== me) : undefined;
  const [changed, setChanged] = useState(false);
  useFocusEffect(
    useCallback(() => {
      if (other) keyAlert(other.id).then(setChanged).catch(() => {});
    }, [other?.id, missing]),
  );
  if (!missing) return null;
  const ok = !missing.length && !changed;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 20, paddingVertical: 6 }}>
      <Ionicons name={ok ? 'lock-closed' : 'lock-open'} size={12} color={ok ? t.textDim : t.danger} />
      <Text style={{ color: ok ? t.textDim : t.danger, fontSize: 12, flexShrink: 1, textAlign: 'center' }}>
        {changed ? `${other?.name}'s security code changed. Open chat details to check it.` : ok ? 'Messages are end-to-end encrypted' : `Not encrypted yet: ${missing.slice(0, 2).join(' and ')}${missing.length > 2 ? ' and others' : ''} must open the latest Within`}
      </Text>
    </View>
  );
}

/** The number two people compare to be sure their chat reaches only each other's phones. */
export function SecurityCode({ room, me }: { room: ChatRoom; me: string }) {
  const t = useTheme();
  const other = room.kind === 'dm' ? room.members.find((m) => m.id !== me) : undefined;
  if (!other) return null;
  const show = async () => {
    try {
      const devices = await roomDevices(room.id, true);
      await clearKeyAlert(other.id);
      const mine = myIdentity();
      const theirs = (devices[other.id] ?? []).map((d) => d.sign_pub);
      if (!mine || !theirs.length) return Alert.alert('Not encrypted yet', `${other.name} has to open the latest Within first.`);
      const count = (n: number) => (n === 1 ? '1 phone' : `${n} phones`);
      Alert.alert(`Security code with ${other.name}`, `${safetyNumber((devices[me] ?? []).map((d) => d.sign_pub), theirs)}\n\nYou: ${count((devices[me] ?? []).length)}. ${other.name}: ${count(theirs.length)}.\n\nCompare it in person or on a call. If it is the same on both phones, nobody is in between.`);
    } catch {
      Alert.alert('Could not load', 'Check your connection and try again.');
    }
  };
  return (
    <Pressable onPress={show} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 }}>
      <Ionicons name="shield-checkmark-outline" size={22} color={t.accent} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>Security code</Text>
        <Text style={{ color: t.textDim, fontSize: 13 }}>Check that your chat is private to your two phones</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={t.textDim} />
    </Pressable>
  );
}
