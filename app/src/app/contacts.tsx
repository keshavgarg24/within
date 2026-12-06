import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { Screen } from '@/components/Screen';
import { Button, Card, Empty, TextField } from '@/components/ui';
import { useQuery } from '@/hooks/useQuery';
import { api } from '@/lib/api';
import { space, type, useTheme } from '@/theme';
import type { Contact } from '@/types';

export default function Contacts() {
  const t = useTheme();
  const q = useQuery(() => api.get<Contact[]>('/v1/me/emergency-contacts'), []);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [err, setErr] = useState<string | null>(null);

  const add = async () => {
    setErr(null);
    try {
      await api.post('/v1/me/emergency-contacts', { name, phone });
      setName('');
      setPhone('');
      q.refetch();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    }
  };

  return (
    <Screen title="Emergency contacts" back refreshing={q.loading} onRefresh={q.refetch}>
      {q.data?.length === 0 ? <Empty icon="call" title="No contacts yet" body="Add people to call quickly if you ever need help." /> : null}
      {q.data?.map((c) => (
        <Card key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
          <View style={{ flex: 1 }}>
            <Text style={[type.h2, { color: t.text }]}>{c.name}</Text>
            <Text style={[type.small, { color: t.textDim }]}>{c.phone}</Text>
          </View>
          <Pressable onPress={() => Linking.openURL(`tel:${c.phone.replace(/\s/g, '')}`)} accessibilityLabel={`Call ${c.name}`}>
            <Ionicons name="call" size={24} color={t.success} />
          </Pressable>
          <Pressable onPress={async () => { await api.del(`/v1/me/emergency-contacts/${c.id}`); q.refetch(); }} accessibilityLabel={`Remove ${c.name}`}>
            <Ionicons name="trash-outline" size={22} color={t.textDim} />
          </Pressable>
        </Card>
      ))}
      <Card style={{ gap: space.md }}>
        <TextField label="Name" value={name} onChangeText={setName} />
        <TextField label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+91 98765 43210" />
        {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
        <Button title="Add contact" onPress={add} disabled={!name.trim() || phone.trim().length < 5} />
      </Card>
    </Screen>
  );
}
