import '@/lib/tracking'; // registers the background location and geofence tasks at startup
import '@/lib/push'; // registers the silent-push task at startup
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppLock } from '@/components/AppLock';
import { CallBar } from '@/components/CallBar';
import { AnimatedSplash } from '@/components/brand/AnimatedSplash';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Session } from '@/components/Session';
import { Toasts } from '@/components/Toasts';
import { RemoteBanner } from '@/components/RemoteBanner';
import { UpdateGate } from '@/components/UpdateGate';
import { useCaptureGuard, usePrivacy } from '@/lib/privacy/store';
import { useAuth } from '@/store/auth';
import { useBrand } from '@/store/brand';
import { useSeason } from '@/store/season';
import { useFlags } from '@/store/flags';
import { useTheme } from '@/theme';

// The native splash stays until the animated one is on screen, so there is no flash between them.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const status = useAuth((s) => s.status);
  const pending = useAuth((s) => !!s.me?.deletion_due_at);
  const bootstrap = useAuth((s) => s.bootstrap);
  const t = useTheme();
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    Promise.all([useBrand.getState().restore(), useSeason.getState().restore()]).then(() => useFlags.getState().loadPublic());
    bootstrap();
  }, [bootstrap]);

  const inApp = status === 'signedIn' && !pending;
  useCaptureGuard('app', usePrivacy((s) => s.screenshots === 'app') && inApp);
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: t.bg }}>
      <SafeAreaProvider>
        <KeyboardProvider>
        <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
        {status !== 'loading' ? (
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.bg } }}>
            <Stack.Protected guard={inApp}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="member/[id]" />
              <Stack.Screen name="drive" />
              <Stack.Screen name="circle/[id]" />
              <Stack.Screen name="circle/invite" options={{ presentation: 'modal' }} />
              <Stack.Screen name="circle/requests" />
              <Stack.Screen name="chat/[id]" />
              <Stack.Screen name="chat/info" />
              <Stack.Screen name="chat/folder" />
              <Stack.Screen name="chat/broadcasts" />
              <Stack.Screen name="chat/forward" options={{ presentation: 'modal' }} />
              <Stack.Screen name="join-group" options={{ presentation: 'modal' }} />
              <Stack.Screen name="calls" />
              <Stack.Screen name="call" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
              <Stack.Screen name="settings/chat-privacy" />
              <Stack.Screen name="settings/privacy-center" />
              <Stack.Screen name="post/[id]" />
              <Stack.Screen name="profile/[id]" />
              <Stack.Screen name="settings/index" />
              <Stack.Screen name="notifications" />
              <Stack.Screen name="friends" />
              <Stack.Screen name="contacts" />
              <Stack.Screen name="share-links" />
              <Stack.Screen name="meetup" />
              <Stack.Screen name="onboarding" options={{ presentation: 'fullScreenModal', gestureEnabled: false }} />
              <Stack.Screen name="join" options={{ presentation: 'modal' }} />
              <Stack.Screen name="place" options={{ presentation: 'modal' }} />
              <Stack.Screen name="journey" options={{ presentation: 'modal' }} />
              <Stack.Screen name="new-chat" options={{ presentation: 'modal' }} />
              <Stack.Screen name="compose" options={{ presentation: 'modal' }} />
              <Stack.Screen name="edit-profile" options={{ presentation: 'modal' }} />
              <Stack.Screen name="sos" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
              <Stack.Screen name="story" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
            </Stack.Protected>
            <Stack.Protected guard={status === 'signedIn' && pending}>
              <Stack.Screen name="restore" />
            </Stack.Protected>
            <Stack.Protected guard={status === 'signedOut'}>
              <Stack.Screen name="(auth)" />
            </Stack.Protected>
          </Stack>
        ) : null}
        {inApp ? <Session /> : null}
        <OfflineBanner />
        {inApp ? <CallBar /> : null}
        <RemoteBanner />
        <UpdateGate />
        <Toasts />
        <AppLock />
        {!splashDone ? <AnimatedSplash ready={status !== 'loading'} onDone={() => setSplashDone(true)} /> : null}
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
