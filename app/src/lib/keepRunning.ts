import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { Alert, Linking, Platform } from 'react-native';

// Many Android makers stop background apps to save battery, which stops location sharing. This asks, once, for Within
// to be left running, and says where the setting is on the person's own phone brand.

const KEY = 'within.keeprunning.asked';

export const brandSteps = (): string => {
  const make = (Device.manufacturer ?? '').toLowerCase();
  if (/xiaomi|redmi|poco/.test(make)) return 'Settings > Apps > Manage apps > Within > Autostart: on, and Battery saver: No restrictions.';
  if (/samsung/.test(make)) return 'Settings > Battery > Background usage limits > Never sleeping apps > add Within.';
  if (/oppo|realme|oneplus/.test(make)) return 'Settings > Battery > Within > Allow background activity, and turn Auto launch on.';
  if (/vivo|iqoo/.test(make)) return 'Settings > Battery > Background power consumption > Within > Allow.';
  if (/huawei|honor/.test(make)) return 'Settings > Battery > App launch > Within > Manage manually, and allow all three switches.';
  return 'Settings > Apps > Within > Battery > Unrestricted.';
};

export const openBatterySettings = () => Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS').catch(() => Linking.openSettings());

export async function askToKeepRunning(force = false) {
  if (Platform.OS !== 'android') return;
  if (!force && (await SecureStore.getItemAsync(KEY).catch(() => null))) return;
  await SecureStore.setItemAsync(KEY, '1').catch(() => {});
  Alert.alert('Keep Within running', `So your people can always see you are safe, Within needs to run in the background.\n\n${brandSteps()}`, [
    { text: 'Later', style: 'cancel' },
    { text: 'Open settings', onPress: () => void openBatterySettings() },
  ]);
}
