import { useEffect, useRef } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { LogoMark } from '@/components/brand/LogoMark';
import { useAppLock } from '@/lib/appLock';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme';

const AFTER_MS = 30_000;

/** Covers the app after 30 seconds in the background when the person turned on the lock. */
export function AppLock() {
  const t = useTheme();
  const { enabled, locked, load, lock, unlock } = useAppLock();
  const signedIn = useAuth((s) => s.status === 'signedIn');
  const left = useRef(0);

  useEffect(() => {
    load();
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
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg, zIndex: 90, alignItems: 'center', justifyContent: 'center', gap: 20 }]}>
      <View style={{ backgroundColor: '#a63d60', borderRadius: 36, padding: 6 }}>
        <LogoMark size={96} />
      </View>
      <Text style={{ color: t.text, fontSize: 20, fontWeight: '800' }}>Within is locked</Text>
      <Pressable onPress={() => void unlock()} style={{ backgroundColor: t.primary, paddingHorizontal: 28, height: 52, borderRadius: 26, justifyContent: 'center' }}>
        <Text style={{ color: t.onPrimary, fontWeight: '700', fontSize: 16 }}>Unlock</Text>
      </Pressable>
    </View>
  );
}
