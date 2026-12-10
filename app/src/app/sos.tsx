import * as Haptics from 'expo-haptics';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { cancelCrash, CRASH_SECONDS, sendCrash } from '@/lib/crash';
import { currentPoint } from '@/lib/tracking';
import type { Circle, Contact } from '@/types';

const RED = '#C81E36';

/** A countdown before anything is sent, then the alert to every circle and quick dialling of emergency contacts. */
export default function Sos() {
  const crash = useLocalSearchParams<{ mode?: string }>().mode === 'crash';
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [left, setLeft] = useState(crash ? CRASH_SECONDS : 10);
  const [state, setState] = useState<'counting' | 'sent' | 'failed'>('counting');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const done = useRef(false);

  useEffect(() => {
    api.get<Contact[]>('/v1/me/emergency-contacts').then(setContacts).catch(() => {});
  }, []);

  const send = async () => {
    if (done.current) return;
    done.current = true;
    try {
      if (crash) await sendCrash(0);
      else {
        const p = await currentPoint();
        const circles = await api.get<Circle[]>('/v1/circles');
        const results = await Promise.allSettled(circles.map((c) => api.post(`/v1/circles/${c.id}/sos`, p ? { lat: p.lat, lng: p.lng } : {})));
        if (!results.some((r) => r.status === 'fulfilled')) throw new Error('nobody was alerted');
      }
      setState('sent');
    } catch {
      done.current = false;
      setState('failed');
    }
  };

  useEffect(() => {
    if (state !== 'counting') return;
    if (left <= 0) return void send();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    const id = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(id);
  }, [left, state]);

  const close = () => {
    done.current = true;
    if (crash) cancelCrash();
    router.back();
  };

  return (
    <View style={{ flex: 1, backgroundColor: RED, padding: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, justifyContent: 'space-between' }}>
      <View style={{ alignItems: 'center', gap: 16 }}>
        <Text allowFontScaling={false} style={{ color: '#ffffffcc', fontSize: 15, fontWeight: '800', letterSpacing: 4 }}>SOS</Text>
        <Text style={{ color: '#fff', fontSize: 30, fontWeight: '900', textAlign: 'center' }}>
          {state === 'sent' ? 'Your spaces are alerted' : state === 'failed' ? 'Could not send' : crash ? 'Are you OK?' : 'Sending SOS'}
        </Text>
        <Text style={{ color: '#ffffffdd', fontSize: 17, textAlign: 'center' }}>
          {state === 'sent' ? 'They received your location.' : state === 'failed' ? 'Check your connection, or call for help below.' : 'Your spaces get your location when the timer ends.'}
        </Text>
        {state === 'counting' ? (
          <View style={{ width: 190, height: 190, borderRadius: 95, borderWidth: 6, borderColor: '#ffffff40', alignItems: 'center', justifyContent: 'center', marginTop: 8 }}>
            <Text allowFontScaling={false} style={{ color: '#fff', fontSize: 84, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{left}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ gap: 12 }}>
        {contacts.slice(0, 3).map((c) => (
          <Pressable key={c.id} onPress={() => Linking.openURL(`tel:${c.phone.replace(/[^+\d]/g, '')}`)} style={{ height: 52, borderRadius: 26, backgroundColor: '#ffffff26', alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Call {c.name}</Text>
          </Pressable>
        ))}
        {state === 'counting' ? <Button title="Send now" variant="soft" onPress={send} /> : null}
        {state === 'failed' ? <Button title="Try again" variant="soft" onPress={send} /> : null}
        <Pressable onPress={close} style={{ height: 56, borderRadius: 28, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: RED, fontWeight: '900', fontSize: 17 }}>{state === 'sent' ? 'Done' : "I'm OK, cancel"}</Text>
        </Pressable>
      </View>
    </View>
  );
}
