import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

type Suggestion = { title: string; subtitle: string };
type Resolved = { name: string; subtitle: string; lat: number; lng: number };

/** The Swift module in native/ (iOS only): Apple's place search, live-traffic ETA and the Siri key store. */
type WithinNative = {
  suggest(query: string, lat: number, lng: number, radius: number): Promise<Suggestion[]>;
  resolve(title: string, subtitle: string, lat: number, lng: number): Promise<Resolved | null>;
  eta(fromLat: number, fromLng: number, toLat: number, toLng: number): Promise<{ seconds: number; meters: number } | null>;
  setSiriConfig(apiUrl: string, token: string): void;
  clearSiriConfig(): void;
};

export const Native: WithinNative | null = Platform.OS === 'ios' ? (requireOptionalNativeModule<WithinNative>('WithinNative') ?? null) : null;
