import { Pressable, Text, useColorScheme, View } from 'react-native';
import { BRAND } from '@/theme';

/** Shown if a screen fails to draw: a way back instead of a closed app. It uses nothing that could fail again. */
export function CrashScreen({ retry }: { retry(): void }) {
  const dark = useColorScheme() === 'dark';
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 32, backgroundColor: dark ? '#0b0b0e' : '#fbf7f8' }}>
      <Text style={{ fontSize: 22, fontWeight: '800', textAlign: 'center', color: dark ? '#fff' : '#1d1419' }}>Something went wrong</Text>
      <Text style={{ fontSize: 15, textAlign: 'center', color: dark ? '#b8b4bd' : '#6d6068' }}>Your data is safe. Try again, or close and reopen Within.</Text>
      <Pressable onPress={retry} accessibilityRole="button" style={{ backgroundColor: BRAND, borderRadius: 16, paddingHorizontal: 28, paddingVertical: 14 }}>
        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 16 }}>Try again</Text>
      </Pressable>
    </View>
  );
}
