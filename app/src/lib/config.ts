import Constants from 'expo-constants';

export const API_URL: string = (Constants.expoConfig?.extra?.apiUrl as string) ?? 'https://d1o85dde8qymgc.cloudfront.net';
export const WS_URL = API_URL.replace(/^http/, 'ws') + '/v1/ws';

// Free vector basemaps (OpenStreetMap data). Light and dark follow the phone setting.
export const MAP_STYLE = {
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};

// Set once the Google OAuth client IDs exist (server GOOGLE_CLIENT_IDS must contain the same IDs).
export const GOOGLE_IOS_CLIENT_ID = '';
export const GOOGLE_ENABLED = GOOGLE_IOS_CLIENT_ID !== '';
