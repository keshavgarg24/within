import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Avatar } from '@/components/Avatar';
import { Screen } from '@/components/Screen';
import { Button, Chip, Group, Row, TextField } from '@/components/ui';
import { api, uploadMedia } from '@/lib/api';
import { useAuth } from '@/store/auth';
import { space, type, useTheme } from '@/theme';

export default function EditProfile() {
  const t = useTheme();
  const router = useRouter();
  const me = useAuth((s) => s.me)!;
  const refreshMe = useAuth((s) => s.refreshMe);
  const [name, setName] = useState(me.display_name);
  const [bio, setBio] = useState(me.bio);
  const [status, setStatus] = useState(me.status);
  const [username, setUsername] = useState(me.username);
  const [lasts, setLasts] = useState(0); // minutes; 0 = until changed
  const [phone, setPhone] = useState(me.phone ?? '');
  const [discoverable, setDiscoverable] = useState(me.discoverable ?? true);
  const [avatarKey, setAvatarKey] = useState<string | null>(me.avatar_key);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const pickAvatar = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.7 });
    if (r.canceled || !r.assets[0]) return;
    try {
      setAvatarKey(await uploadMedia(r.assets[0].uri, r.assets[0].mimeType ?? 'image/jpeg', 'avatar'));
    } catch {
      setErr('Could not upload the photo');
    }
  };

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api.patch('/v1/me', {
        display_name: name, bio, status, phone, discoverable, avatar_key: avatarKey ?? '', status_minutes: lasts,
        username: username !== me.username ? username : undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      await refreshMe();
      router.back();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen title="Edit profile">
      <Pressable onPress={pickAvatar} style={{ alignItems: 'center', gap: 8 }} accessibilityLabel="Change profile photo">
        <Avatar name={name || me.display_name} avatarKey={avatarKey} size={110} />
        <Text style={{ color: t.accent, fontWeight: '700' }}>Change photo</Text>
      </Pressable>
      <TextField label="Name" value={name} onChangeText={setName} />
      <TextField label="Username" value={username} onChangeText={(v) => setUsername(v.toLowerCase().replace(/[^a-z0-9_.]/g, ''))} autoCapitalize="none" autoCorrect={false} />
      <TextField label="Status" value={status} onChangeText={setStatus} placeholder="At school, back at 4" maxLength={80} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {['At work', 'At school', 'Driving, will reply later', 'Busy', 'Home for the night'].map((x) => <Chip key={x} label={x} selected={status === x} onPress={() => setStatus(status === x ? '' : x)} />)}
      </View>
      {status ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {([[0, 'Until I change it'], [60, '1 hour'], [240, '4 hours'], [1440, 'Today']] as const).map(([m, l]) => <Chip key={m} label={l} selected={lasts === m} onPress={() => setLasts(m)} />)}
        </View>
      ) : null}
      <TextField label="Phone (only your spaces see it)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" textContentType="telephoneNumber" placeholder="+91 98765 43210" />
      <TextField label="Bio" value={bio} onChangeText={setBio} multiline style={{ height: 90, paddingTop: 14 }} />
      <Group>
        <Row icon="search" title="Let people find me" subtitle="Appear in username search" right={<Switch value={discoverable} onValueChange={setDiscoverable} trackColor={{ true: t.accent }} />} />
      </Group>
      {err ? <Text style={[type.small, { color: t.danger }]}>{err}</Text> : null}
      <View style={{ marginTop: space.md }}>
        <Button title="Save" onPress={save} loading={busy} disabled={!name.trim()} />
      </View>
    </Screen>
  );
}
