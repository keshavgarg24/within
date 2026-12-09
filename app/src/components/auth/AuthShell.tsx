import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LiveBackdrop } from '@/components/brand/LiveBackdrop';
import { LogoMark } from '@/components/brand/LogoMark';
import { Wordmark } from '@/components/brand/Wordmark';
import { type, useTheme } from '@/theme';

/** The frame of every signed-out screen: the living map behind, the logo above, a rounded sheet for the form. */
export function AuthShell({ title, subtitle, back, children }: { title: string; subtitle?: string; back?: boolean; children: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: '#2a0e1a' }}>
      <StatusBar style="light" />
      <LiveBackdrop />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 20, height: insets.top + 150, justifyContent: 'center' }}>
          {back ? (
            <Pressable onPress={() => router.back()} hitSlop={14} accessibilityLabel="Back" style={{ position: 'absolute', top: insets.top + 10, left: 14, width: 42, height: 42, borderRadius: 21, backgroundColor: '#ffffff26', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="chevron-back" size={24} color="#fff" />
            </Pressable>
          ) : null}
          <View style={{ alignItems: 'center', gap: 10 }}>
            <LogoMark size={54} />
            <Wordmark height={30} />
          </View>
        </View>
        <ScrollView
          style={{ flex: 1, backgroundColor: t.bg, borderTopLeftRadius: 34, borderTopRightRadius: 34 }}
          contentContainerStyle={{ padding: 24, paddingBottom: insets.bottom + 28, gap: 16 }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={{ gap: 4 }}>
            <Text style={[type.title, { color: t.text }]}>{title}</Text>
            {subtitle ? <Text style={[type.body, { color: t.textDim }]}>{subtitle}</Text> : null}
          </View>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
