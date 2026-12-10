import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { LogoMark } from '@/components/brand/LogoMark';
import { ScreenFrame } from '@/components/ScreenFrame';
import { ICON_CHOICES, currentIcon, iconsSupported, setIcon } from '@/lib/appIcon';
import { type, useTheme } from '@/theme';

/** Pick the app icon: the standard one or a festival one. The system confirms each change itself. */
export default function IconScreen() {
  const t = useTheme();
  const [now, setNow] = useState<string | null>(currentIcon());
  const choose = async (id: string | null) => {
    try {
      await setIcon(id);
      setNow(id);
    } catch (e) {
      Alert.alert('Could not change the icon', e instanceof Error ? e.message : 'Try again.');
    }
  };
  return (
    <ScreenFrame title="App icon" subtitle={iconsSupported() ? 'Choose how Within looks on your home screen.' : 'This build does not support changing the icon.'}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
        {ICON_CHOICES.map((c) => (
          <Pressable key={c.name} disabled={!iconsSupported()} onPress={() => choose(c.id)} accessibilityRole="button" accessibilityLabel={c.name} style={{ width: '30%', alignItems: 'center', gap: 8, opacity: iconsSupported() ? 1 : 0.5 }}>
            <View style={{ borderRadius: 22, borderWidth: now === c.id ? 3 : 0, borderColor: t.accent, padding: now === c.id ? 2 : 0 }}>
              <LinearGradient colors={c.colors} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 84, height: 84, borderRadius: 19, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                <LogoMark size={84} />
              </LinearGradient>
            </View>
            <Text style={[type.small, { color: t.text, textAlign: 'center' }]}>{c.name}</Text>
          </Pressable>
        ))}
      </View>
    </ScreenFrame>
  );
}
