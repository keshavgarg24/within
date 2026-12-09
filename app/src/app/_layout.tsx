import '@/lib/tracking'; // registers the background location task at startup
import '@/lib/push'; // registers the silent-push task at startup
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Session } from '@/components/Session';
import { Toasts } from '@/components/Toasts';
import { useAuth } from '@/store/auth';
import { useTheme } from '@/theme';

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const status = useAuth((s) => s.status);
  const bootstrap = useAuth((s) => s.bootstrap);
  const t = useTheme();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);
  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [status]);

  if (status === 'loading') return null;
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: t.bg }}>
      <SafeAreaProvider>
        <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
          <Stack.Protected guard={status === 'signedIn'}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="member/[id]" />
            <Stack.Screen name="drive" />
            <Stack.Screen name="circle/[id]" />
            <Stack.Screen name="chat/[id]" />
            <Stack.Screen name="post/[id]" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="notifications" />
            <Stack.Screen name="friends" />
            <Stack.Screen name="contacts" />
            <Stack.Screen name="join" options={{ presentation: 'modal' }} />
            <Stack.Screen name="place" options={{ presentation: 'modal' }} />
            <Stack.Screen name="journey" options={{ presentation: 'modal' }} />
            <Stack.Screen name="new-chat" options={{ presentation: 'modal' }} />
            <Stack.Screen name="compose" options={{ presentation: 'modal' }} />
            <Stack.Screen name="edit-profile" options={{ presentation: 'modal' }} />
            <Stack.Screen name="sos" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
            <Stack.Screen name="story" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
          </Stack.Protected>
          <Stack.Protected guard={status === 'signedOut'}>
            <Stack.Screen name="(auth)" />
          </Stack.Protected>
        </Stack>
        {status === 'signedIn' ? <Session /> : null}
        <Toasts />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
