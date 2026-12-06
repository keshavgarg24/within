import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { api } from './api';

// In-app banners are drawn by the app itself (see components/Toasts), so the OS banner is suppressed while open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Registers this phone's native push token (APNs on iOS, FCM on Android) with the server. */
export async function registerForPush(): Promise<'ok' | 'denied' | 'unsupported'> {
  if (!Device.isDevice) return 'unsupported'; // simulators have no push token
  let perm = await Notifications.getPermissionsAsync();
  if (perm.status !== 'granted') perm = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  if (perm.status !== 'granted') return 'denied';
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Within',
      importance: Notifications.AndroidImportance.HIGH,
      lightColor: '#a63d60',
    });
  }
  const t = await Notifications.getDevicePushTokenAsync();
  await api.put('/v1/me/device', { platform: Platform.OS === 'ios' ? 'ios' : 'android', push_token: String(t.data) });
  return 'ok';
}
