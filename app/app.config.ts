import { existsSync } from 'fs';
import type { ExpoConfig } from 'expo/config';

// Single backend: the AWS deployment at its own address (override with EXPO_PUBLIC_API_URL for experiments).
const API_URL = process.env.EXPO_PUBLIC_API_URL ?? 'https://within.keshavgarg.com';
const BRAND = '#a63d60';
const SPLASH = '#a63d60';
const CAMERA = 'Within uses the camera for photos, snaps, stories and your profile picture.';
const MIC = 'Within uses the microphone for calls, voice messages and videos.';
const PHOTOS = 'Within lets you choose photos and videos to share and for your profile picture.';

// Google sign-in is switched on by providing the OAuth client IDs (see README: Google sign-in).
// Client IDs are public identifiers (not secrets). The Web one, which Android sign-in needs, can also arrive from the
// server at run time, so adding it later needs no new build.
const G_IOS = process.env.GOOGLE_IOS_CLIENT_ID ?? '250413373127-na01asgm670qrj069lv6r28buljp9p6v.apps.googleusercontent.com';
const G_WEB = process.env.GOOGLE_WEB_CLIENT_ID ?? '250413373127-qm5t92fdi6f4053deb7h6ujcab93990k.apps.googleusercontent.com';
const googlePlugin: NonNullable<ExpoConfig['plugins']> = G_IOS
  ? [['@react-native-google-signin/google-signin', { iosUrlScheme: `com.googleusercontent.apps.${G_IOS.split('.apps.googleusercontent.com')[0]}` }]]
  : [];

const config: ExpoConfig = {
  name: 'Within',
  slug: 'within',
  scheme: 'within',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic', // follows the phone's light/dark setting
  ios: {
    bundleIdentifier: 'com.keshavgarg.within',
    buildNumber: '100',
    appleTeamId: 'WZJ85J7B92',
    supportsTablet: false,
    // https://within.keshavgarg.com/join/CODE and /g/CODE open the app itself
    associatedDomains: ['applinks:within.keshavgarg.com'],
    // opaque light, dark and tinted artwork, so every surface (including notifications) shows the real icon
    icon: { light: './assets/icon.png', dark: './assets/icon-dark.png', tinted: './assets/icon-tinted.png' },
    entitlements: {
      // SOS, crash and arrival alerts break through Focus modes.
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
    infoPlist: {
      UIBackgroundModes: ['location', 'remote-notification', 'fetch', 'audio', 'voip'],
      NSLocationWhenInUseUsageDescription: 'Within shows where you are on the map for the people in your spaces.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Within shares your location with your spaces in the background so they can see you are safe, and alerts them when you arrive or leave places.',
      NSLocationAlwaysUsageDescription:
        'Within shares your location with your spaces in the background so they can see you are safe.',
      NSMotionUsageDescription: 'Within uses motion data to detect driving and to notice a possible crash.',
      NSCameraUsageDescription: CAMERA,
      NSPhotoLibraryUsageDescription: PHOTOS,
      // the share sheet's "Save Image" needs this, or it closes the app
      NSPhotoLibraryAddUsageDescription: 'Within saves a photo to your library when you choose Save.',
      NSFaceIDUsageDescription: 'Within can ask for Face ID before opening, to keep your family\'s locations private.',
      NSMicrophoneUsageDescription: MIC,
      LSApplicationQueriesSchemes: ['tel', 'sms', 'maps', 'comgooglemaps'],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: 'com.consumer.within',
    versionCode: 100,
    intentFilters: [
      { action: 'VIEW', autoVerify: true, data: [{ scheme: 'https', host: 'within.keshavgarg.com', pathPrefix: '/join' }, { scheme: 'https', host: 'within.keshavgarg.com', pathPrefix: '/g' }], category: ['BROWSABLE', 'DEFAULT'] },
    ],
    // Firebase config enables push on Android; the build works without it (no push).
    ...(existsSync('./google-services.json') ? { googleServicesFile: './google-services.json' } : {}),
    adaptiveIcon: { foregroundImage: './assets/adaptive-icon.png', monochromeImage: './assets/monochrome-icon.png', backgroundColor: SPLASH },
    permissions: [
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'POST_NOTIFICATIONS',
      'CAMERA',
      'RECORD_AUDIO',
      'MANAGE_OWN_CALLS',
      'BLUETOOTH_CONNECT',
    ],
  },
  plugins: [
    'expo-router',
    './plugins/android-release',
    // chat: encrypted local database with full-text search
    ['expo-sqlite', { useSQLCipher: true, enableFTS: true }],
    ['expo-audio', { microphonePermission: MIC }],
    'expo-video',
    // calls: media engine, then the system call screen and VoIP push
    ['@config-plugins/react-native-webrtc', { microphonePermission: MIC, cameraPermission: CAMERA }],
    ['expo-callkit-telecom', { microphonePermission: MIC, cameraPermission: CAMERA, supportsVideo: false, incomingCallTimeout: 45 }],
    ['expo-build-properties', { android: { minSdkVersion: 26 } }],
    'expo-secure-store',
    'expo-image',
    'expo-font',
    ['expo-splash-screen', { image: './assets/splash-icon.png', resizeMode: 'contain', backgroundColor: SPLASH, imageWidth: 8 }],
    ['expo-location', { isIosBackgroundLocationEnabled: true, isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true }],
    ['expo-notifications', { color: BRAND, icon: './assets/notification-icon.png' }],
    ['expo-local-authentication', { faceIDPermission: 'Within can ask for Face ID before opening, to keep your family\'s locations private.' }],
    ...googlePlugin,
    [
      'expo-alternate-app-icons',
      ['NewYear:new_year', 'Republic:republic', 'Holi:holi', 'Independence:independence', 'Diwali:diwali', 'Christmas:christmas'].map((pair) => {
        const [name, file] = pair.split(':') as [string, string];
        return { name, ios: `./assets/icons/${file}-icon.png`, android: { foregroundImage: `./assets/icons/${file}-foreground.png`, backgroundColor: SPLASH } };
      }),
    ],
    // "false" here deletes the permission text from the app, and iOS then closes it the moment the camera is asked for
    ['expo-image-picker', { photosPermission: PHOTOS, cameraPermission: CAMERA, microphonePermission: MIC }],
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
