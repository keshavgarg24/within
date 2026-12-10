import Constants from 'expo-constants';

export const API_URL: string = (Constants.expoConfig?.extra?.apiUrl as string) ?? 'https://d1o85dde8qymgc.cloudfront.net';
export const WS_URL = API_URL.replace(/^http/, 'ws') + '/v1/ws';

// Android basemaps (iOS uses Apple Maps). Light and dark follow the phone setting.
export const MAP_STYLE = {
  // OpenFreeMap: free, no key. Liberty is colourful with shops, stations, parks and 3D buildings, like Apple Maps.
  light: 'https://tiles.openfreemap.org/styles/liberty',
  dark: 'https://tiles.openfreemap.org/styles/fiord',
};

export const SATELLITE_STYLE = {
  version: 8 as const,
  sources: {
    imagery: {
      type: 'raster' as const,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      attribution: 'Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [{ id: 'imagery', type: 'raster' as const, source: 'imagery' }],
};

// Set once the Google OAuth client IDs exist (server GOOGLE_CLIENT_IDS must contain the same IDs).
export const GOOGLE_IOS_CLIENT_ID = '';
export const GOOGLE_ENABLED = GOOGLE_IOS_CLIENT_ID !== '';
