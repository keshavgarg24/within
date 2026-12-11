import { useEffect, useState } from 'react';
import { Alert, Text } from 'react-native';
import { ScreenFrame } from '@/components/ScreenFrame';
import { Button, Group, Row, SectionTitle, TextField, Toggle } from '@/components/ui';
import { useAppLock } from '@/lib/appLock';
import { useChats } from '@/lib/chat/store';
import { roomTitle } from '@/lib/chat/text';
import { useDecoy } from '@/lib/decoy';
import { type, useTheme } from '@/theme';

/** Setting up the second space: a code, and which chats it shows. */
export default function Decoy() {
  const t = useTheme();
  const { configured, rooms: picked, active, load, setCode, toggleRoom } = useDecoy();
  const lock = useAppLock();
  const me = useChats((s) => s.me);
  const rooms = useChats((s) => s.rooms);
  const [code, setDraft] = useState('');
  useEffect(() => {
    void load();
  }, []);

  if (active) return <ScreenFrame title="Privacy">{null}</ScreenFrame>;

  const save = async () => {
    if (!lock.enabled && !(await lock.setEnabled(true))) return Alert.alert('Turn on app lock', 'The second space opens from the lock screen, so app lock has to be on.');
    await setCode(code);
    setDraft('');
    Alert.alert('Saved', 'On the lock screen, choose “Enter a code instead” and type this code to open only the chats you pick below.');
  };

  return (
    <ScreenFrame title="Second space">
      <Text style={[type.body, { color: t.textDim }]}>
        A code that opens Within showing only the chats you choose. It hides other chats on screen; it does not hide your map, or notifications already on your lock screen.
      </Text>
      <TextField label={configured ? 'New code (4 to 8 digits)' : 'Code (4 to 8 digits)'} icon="keypad-outline" value={code} onChangeText={(v) => setDraft(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secureTextEntry />
      <Button title={configured ? 'Change code' : 'Create the second space'} variant="accent" onPress={save} disabled={code.length < 4} />
      {configured ? (
        <>
          <SectionTitle>Chats it shows</SectionTitle>
          <Group>
            {Object.values(rooms)
              .filter((r) => !r.mine.hidden && !r.mine.locked)
              .map((r) => (
                <Row key={r.id} icon="chatbubble" title={roomTitle(r, me)} right={<Toggle value={picked.includes(r.id)} onChange={() => void toggleRoom(r.id)} />} />
              ))}
          </Group>
          <Button title="Remove the second space" variant="outline" onPress={() => void setCode(null)} />
        </>
      ) : null}
    </ScreenFrame>
  );
}
