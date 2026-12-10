import Constants from 'expo-constants';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Emblem } from '@/components/brand/Emblem';
import { olderThan } from '@/lib/version';
import { useFlags } from '@/store/flags';
import { SPLASH } from '@/theme';

/** Shown when the admin console says this version is too old to keep using. */
export function UpdateGate() {
  const config = useFlags((s) => s.config);
  const minimum = Platform.OS === 'ios' ? config.min_version_ios : config.min_version_android;
  if (!minimum || !olderThan(String(Constants.expoConfig?.version ?? '0'), minimum)) return null;
  return (
    <View style={[StyleSheet.absoluteFill, { zIndex: 90, backgroundColor: SPLASH, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 18 }]}>
      <Emblem height={40} />
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700', textAlign: 'center' }}>Please update Within</Text>
      <Text style={{ color: '#ffffffd0', fontSize: 15, textAlign: 'center', lineHeight: 22 }}>
        {config.update_message || 'This version no longer works with the service. Ask the person who invited you for the new one.'}
      </Text>
    </View>
  );
}
