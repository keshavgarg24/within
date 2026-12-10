import { existsSync } from 'fs';
import type { ExpoConfig } from 'expo/config';

// Single backend: the CloudFront address of the AWS deployment (override with EXPO_PUBLIC_API_URL for experiments).
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://d1o85dde8qymgc.cloudfront.net';
const BRAND = '#a63d60';

// Google sign-in is switched on by providing the OAuth client IDs (see README: Google sign-in).
const G_IOS = process.env.GOOGLE_IOS_CLIENT_ID ?? '';
const G_WEB = process.env.GOOGLE_WEB_CLIENT_ID ?? '';
const googlePlugin: NonNullable<ExpoConfig['plugins']> = G_IOS
  ? [['@react-native-google-signin/google-signin', { iosUrlScheme: `com.googleusercontent.apps.${G_IOS.split('.apps.googleusercontent.com')[0]}` }]]
  : [];

const config: ExpoConfig = {
  name: 'Within',
  slug: 'within',
  scheme: 'within',
  version: '0.2.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic', // follows the phone's light/dark setting
  ios: {
    bundleIdentifier: 'com.keshavgarg.within',
    appleTeamId: 'WZJ85J7B92',
    supportsTablet: false,
    entitlements: {
      // SOS, crash and arrival alerts break through Focus modes.
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
    infoPlist: {
      UIBackgroundModes: ['location', 'remote-notification', 'fetch'],
      NSLocationWhenInUseUsageDescription: 'Within shows where you are on the map for the people in your spaces.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Within shares your location with your spaces in the background so they can see you are safe, and alerts them when you arrive or leave places.',
      NSLocationAlwaysUsageDescription:
        'Within shares your location with your spaces in the background so they can see you are safe.',
      NSMotionUsageDescription: 'Within uses motion data to detect driving and to notice a possible crash.',
      NSCameraUsageDescription: 'Within uses the camera for snaps, stories and profile photos.',
      NSPhotoLibraryUsageDescription: 'Within lets you choose photos for posts, stories and your profile picture.',
      NSFaceIDUsageDescription: 'Within can ask for Face ID before opening, to keep your family\'s locations private.',
      NSMicrophoneUsageDescription: 'Within uses the microphone for voice messages and videos.',
      LSApplicationQueriesSchemes: ['tel', 'sms', 'maps', 'comgooglemaps'],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'com.consumer.within',
    // Firebase config enables push on Android; the build works without it (no push).
    ...(existsSync('./google-services.json') ? { googleServicesFile: './google-services.json' } : {}),
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: BRAND },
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
    './plugins/android-release',
    'expo-secure-store',
    'expo-image',
    'expo-font',
    ['expo-splash-screen', { image: './assets/splash-icon.png', resizeMode: 'contain', backgroundColor: BRAND, imageWidth: 220 }],
    ['expo-location', { isIosBackgroundLocationEnabled: true, isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }],
    ['expo-notifications', { color: BRAND, icon: './assets/notification-icon.png' }],
    ['expo-local-authentication', { faceIDPermission: 'Within can ask for Face ID before opening, to keep your family\'s locations private.' }],
    ...googlePlugin,
    [
      'expo-alternate-app-icons',
      ([
        ['NewYear', 'new_year', '#1a1c52'],
        ['Republic', 'republic', '#1c7a4a'],
        ['Holi', 'holi', '#7a3fb8'],
        ['Independence', 'independence', '#1c7a4a'],
        ['Diwali', 'diwali', '#6b2410'],
        ['Christmas', 'christmas', '#1f5a3b'],
      ] as const).map(([name, file, bg]) => ({ name, ios: `./assets/icons/${file}-icon.png`, android: { foregroundImage: './assets/adaptive-icon.png', backgroundColor: bg } })),
    ],
    ['expo-image-picker', { photosPermission: false, cameraPermission: false }],
    '@maplibre/maplibre-react-native',
    'expo-app-intents',
    [
      'expo-widgets',
      {
        groupIdentifier: 'group.com.keshavgarg.within',
        enablePushNotifications: true,
        frequentUpdates: true,
        enableAndroid: true,
        widgets: [
          {
            name: 'FamilyWidget',
            displayName: 'My space',
            description: 'See where your people are.',
            ios: { supportedFamilies: ['systemSmall', 'systemMedium', 'accessoryRectangular', 'accessoryCircular', 'accessoryInline'] },
          },
        ],
      },
    ],
  ],
  experiments: { typedRoutes: false, inlineModules: { watchedDirectories: ['app-intents'] } },
  extra: { apiUrl: API_URL, googleIosClientId: G_IOS || undefined, googleWebClientId: G_WEB || undefined },
};

export default config;
