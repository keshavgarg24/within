import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Emblem } from '@/components/brand/Emblem';
import { type, useTheme } from '@/theme';

/** The frame of the sign-in, sign-up and password screens: calm, flat, the logo small at the top. */
export function AuthShell({ title, subtitle, back, children }: { title: string; subtitle?: string; back?: boolean; children: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      <View style={{ paddingTop: insets.top + 6, paddingHorizontal: 16, height: insets.top + 58, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ width: 44 }}>
          {back ? (
            <Pressable onPress={() => router.back()} hitSlop={14} accessibilityRole="button" accessibilityLabel="Back" style={{ width: 40, height: 40, justifyContent: 'center' }}>
              <Ionicons name="chevron-back" size={26} color={t.text} />
            </Pressable>
          ) : null}
        </View>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Emblem height={17} color={t.accent} />
        </View>
        <View style={{ width: 44 }} />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 22, paddingBottom: insets.bottom + 28, gap: 16 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={{ gap: 6, marginBottom: 6 }}>
            <Text style={[type.title, { color: t.text }]}>{title}</Text>
            {subtitle ? <Text style={[type.body, { color: t.textDim }]}>{subtitle}</Text> : null}
          </View>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
