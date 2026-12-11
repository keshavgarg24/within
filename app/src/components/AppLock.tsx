import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { Emblem } from '@/components/brand/Emblem';
import { useAppLock } from '@/lib/appLock';
import { useDecoy } from '@/lib/decoy';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme';

const AFTER_MS = 30_000;

/** Covers the app after 30 seconds in the background when the person turned on the lock. */
export function AppLock() {
  const t = useTheme();
  const { enabled, locked, load, lock, unlock } = useAppLock();
  const signedIn = useAuth((s) => s.status === 'signedIn');
  const left = useRef(0);
  const [code, setCode] = useState<string | null>(null); // null: the code field is closed
  const [wrong, setWrong] = useState(0);

  useEffect(() => {
    load();
    void useDecoy.getState().load();
  }, [signedIn]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') left.current = Date.now();
      if (s === 'active' && left.current && Date.now() - left.current > AFTER_MS) lock();
      if (s === 'active') left.current = 0;
    });
    return () => sub.remove();
  }, [lock]);
  useEffect(() => {
    if (enabled && locked && signedIn) void unlock();
  }, [enabled, locked, signedIn]);

  if (!enabled || !locked || !signedIn) return null;

  // The code field is always offered, so its presence says nothing about whether a second space exists.
  const tryCode = async () => {
    if (!code) return;
    if (await useDecoy.getState().matches(code)) {
      useDecoy.setState({ active: true });
      useAppLock.setState({ locked: false });
      setCode(null);
      setWrong(0);
    } else {
      setWrong((n) => n + 1);
      setCode('');
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, zIndex: 90 }]}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 20, paddingHorizontal: 32 }}>
        <Emblem height={34} color={t.accent} />
        <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>Within is locked</Text>
        <Pressable onPress={() => void unlock()} accessibilityRole="button" style={{ backgroundColor: t.primary, paddingHorizontal: 28, height: 52, borderRadius: 26, justifyContent: 'center' }}>
          <Text style={{ color: t.onPrimary, fontWeight: '700', fontSize: 16 }}>Unlock</Text>
        </Pressable>
        {code === null ? (
          <Pressable onPress={() => setCode('')} hitSlop={10} accessibilityRole="button">
            <Text style={{ color: t.textDim, fontWeight: '600' }}>Enter a code instead</Text>
          </Pressable>
        ) : (
          <View style={{ alignItems: 'center', gap: 8 }}>
            <TextInput
              value={code}
              onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 8))}
              onSubmitEditing={tryCode}
              autoFocus
              secureTextEntry
              keyboardType="number-pad"
              returnKeyType="done"
              editable={wrong < 5}
              accessibilityLabel="Code"
              style={{ width: 200, height: 52, borderRadius: 14, borderWidth: 1, borderColor: t.border, color: t.text, fontSize: 22, textAlign: 'center', letterSpacing: 6 }}
            />
            <Pressable onPress={tryCode} hitSlop={10} disabled={code.length < 4 || wrong >= 5}>
              <Text style={{ color: code.length < 4 ? t.textDim : t.accent, fontWeight: '800' }}>Open</Text>
            </Pressable>
            {wrong ? <Text style={{ color: t.danger, fontSize: 13 }}>{wrong >= 5 ? 'Too many tries. Use Unlock.' : 'Wrong code'}</Text> : null}
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
