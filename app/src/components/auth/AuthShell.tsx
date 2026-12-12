import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ReactNode } from 'react';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { BuddyScene, type Mood, type Prop } from '@/components/brand/Buddy';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type, useTheme, z } from '@/theme';

/**
 * The frame of the sign-in, sign-up and password screens: the brand colour with the logo on top, and the form on a
 * sheet that rises over it, the same pair as the website.
 */
type Scene = { prop?: Prop; mood?: Mood; friend?: boolean; wave?: boolean };

export function AuthShell({ title, subtitle, back, scene, children }: { title: string; subtitle?: string; back?: boolean; scene?: Scene; children: ReactNode }) {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const artHeight = (width * 300) / 460;
  return (
    <View style={{ flex: 1, backgroundColor: '#f1d6e0' }}>
      <StatusBar style="dark" />
      <View style={{ paddingTop: insets.top }}>
        <Animated.View entering={FadeIn.duration(420)}>
          <BuddyScene width={width} prop={scene?.prop ?? 'none'} mood={scene?.mood ?? 'smile'} friend={scene?.friend} wave={scene?.wave ?? true} />
        </Animated.View>
        {back ? (
          <Pressable onPress={() => router.back()} hitSlop={14} accessibilityRole="button" accessibilityLabel="Back" style={{ position: 'absolute', top: insets.top + 8, left: 14, width: 40, height: 40, borderRadius: 20, backgroundColor: '#ffffffcc', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="chevron-back" size={22} color="#6e2540" />
          </Pressable>
        ) : null}
      </View>
      <KeyboardAvoidingView style={{ flex: 1, marginTop: -26 }} behavior="padding">
        <View style={{ flex: 1, backgroundColor: t.bg, borderTopLeftRadius: 30, borderTopRightRadius: 30, overflow: 'hidden' }}>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingTop: z(24), paddingBottom: insets.bottom + 28, gap: z(15) }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
