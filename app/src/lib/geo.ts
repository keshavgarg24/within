import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

export function distance(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = Math.PI / 180;
  const x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742017.6 * Math.asin(Math.min(1, Math.sqrt(x)));
}

const cache = new Map<string, Promise<string>>();

/** Street address from the phone's own geocoder (free, on both platforms). */
export function address(lat: number, lng: number): Promise<string> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  let hit = cache.get(key);
  if (!hit) {
    hit = Location.reverseGeocodeAsync({ latitude: lat, longitude: lng })
      .then(([a]) => (a ? [a.name, a.district ?? a.city].filter(Boolean).join(', ') : key))
      .catch(() => {
        cache.delete(key);
        return 'Unknown place';
      });
    cache.set(key, hit);
  }
  return hit;
}

export function directions(lat: number, lng: number, label: string) {
  const q = encodeURIComponent(label);
  Linking.openURL(Platform.OS === 'ios' ? `http://maps.apple.com/?daddr=${lat},${lng}&q=${q}` : `geo:0,0?q=${lat},${lng}(${q})`).catch(() => {});
}

/** Rough driving time when no routing service is involved: 28 km/h door to door. */
export const roughEta = (meters: number) => Math.round((meters * 1.35) / 7.8);
