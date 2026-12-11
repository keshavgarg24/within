import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Emblem } from '@/components/brand/Emblem';
import { SPLASH, type, useTheme, z } from '@/theme';

/**
 * The frame of the sign-in, sign-up and password screens: the brand colour with the logo on top, and the form on a
 * sheet that rises over it, the same pair as the website.
 */
export function AuthShell({ title, subtitle, back, children }: { title: string; subtitle?: string; back?: boolean; children: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: SPLASH }}>
      <StatusBar style="light" />
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, paddingBottom: z(26) }}>
        <View style={{ height: 44, flexDirection: 'row', alignItems: 'center' }}>
          {back ? (
            <Pressable onPress={() => router.back()} hitSlop={14} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#ffffff1f', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="chevron-back" size={22} color="#fff" />
            </Pressable>
          ) : null}
        </View>
        <View style={{ alignItems: 'center', paddingTop: z(6) }}>
          <Emblem height={z(32)} />
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <View style={{ flex: 1, backgroundColor: t.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' }}>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: z(26), paddingBottom: insets.bottom + 28, gap: z(15) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <View style={{ gap: 5, marginBottom: 4 }}>
              <Text style={[type.title, { color: t.text }]}>{title}</Text>
              {subtitle ? <Text style={[type.body, { color: t.textDim }]}>{subtitle}</Text> : null}
            </View>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}
