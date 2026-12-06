import type { ExpoConfig } from 'expo/config';

// Single backend: the CloudFront address of the AWS deployment (override with EXPO_PUBLIC_API_URL for experiments).
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://d1o85dde8qymgc.cloudfront.net';

const config: ExpoConfig = {
  name: 'Within',
  slug: 'within',
  scheme: 'within',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic', // follows the phone's light/dark setting
  splash: { image: './assets/splash-icon.png', resizeMode: 'contain', backgroundColor: '#a63d60' },
  ios: {
    bundleIdentifier: 'com.keshavgarg.within',
    appleTeamId: 'WZJ85J7B92',
    supportsTablet: false,
    infoPlist: {
      UIBackgroundModes: ['location', 'remote-notification', 'fetch'],
      NSLocationWhenInUseUsageDescription: 'Within shows where you are on the map for the people in your circles.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Within shares your location with your circles in the background so they can see you are safe, and alerts them when you arrive or leave places.',
      NSLocationAlwaysUsageDescription:
        'Within shares your location with your circles in the background so they can see you are safe.',
      NSMotionUsageDescription: 'Within uses motion data to detect driving and to notice a possible crash.',
      NSCameraUsageDescription: 'Within uses the camera for snaps, stories and profile photos.',
      NSPhotoLibraryUsageDescription: 'Within lets you choose photos for posts, stories and your profile picture.',
      NSMicrophoneUsageDescription: 'Within uses the microphone for voice messages and videos.',
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'com.keshavgarg.within',
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: '#a63d60' },
    permissions: [
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
      'CAMERA',
      'RECORD_AUDIO',
    ],
  },
  plugins: [
    'expo-router',
    './plugins/withXcode16',
    'expo-secure-store',
    ['expo-build-properties', { ios: { deploymentTarget: '15.1' } }],
    [
      'expo-location',
      {
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    ['expo-notifications', { color: '#a63d60' }],
    ['expo-image-picker', { photosPermission: false, cameraPermission: false }],
    '@maplibre/maplibre-react-native',
  ],
  experiments: { typedRoutes: true },
  extra: { apiUrl: API_URL },
};

export default config;
