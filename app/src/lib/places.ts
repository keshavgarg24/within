import { api } from './api';
import { Native } from './native';
import type { PlaceHit } from '@/types';

type Near = { lat: number; lng: number } | null;

/**
 * Suggestions as you type. On iPhone Apple's own place search (MapKit) ranks results around you, the same index
 * Apple Maps uses; elsewhere the server searches OpenStreetMap. Saved places of your circles always come first.
 */
export async function suggestPlaces(query: string, near: Near): Promise<PlaceHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const nearParam = near ? `&near=${near.lat.toFixed(5)},${near.lng.toFixed(5)}` : '';
  if (Native) {
    const [saved, apple] = await Promise.all([
      api.get<PlaceHit[]>(`/v1/search/places?q=${encodeURIComponent(q)}&only=saved${nearParam}`).catch(() => [] as PlaceHit[]),
      Native.suggest(q, near?.lat ?? 0, near?.lng ?? 0, near ? 30_000 : 0).catch(() => []),
    ]);
    return [
      ...saved,
      ...apple.map((a) => ({ name: a.title, subtitle: a.subtitle, lat: NaN, lng: NaN, kind: '', source: 'apple' as const })),
    ];
  }
  return api.get<PlaceHit[]>(`/v1/search/places?q=${encodeURIComponent(q)}${nearParam}`).catch(() => []);
}

/** Apple suggestions carry no coordinates until chosen; this looks the chosen one up. */
export async function resolvePlace(hit: PlaceHit, near: Near): Promise<PlaceHit | null> {
  if (Number.isFinite(hit.lat) && Number.isFinite(hit.lng)) return hit;
  if (!Native) return null;
  const r = await Native.resolve(hit.name, hit.subtitle, near?.lat ?? 0, near?.lng ?? 0).catch(() => null);
  return r ? { name: r.name || hit.name, subtitle: r.subtitle || hit.subtitle, lat: r.lat, lng: r.lng, kind: '', source: 'apple' } : null;
}

export type Eta = { seconds: number; meters: number; source: 'apple' | 'osrm' | 'estimate' };

/** Travel time by car. Apple devices ask MapKit (live traffic); others ask the server's routing estimate. */
export async function etaBetween(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<Eta | null> {
  if (Native) {
    const r = await Native.eta(from.lat, from.lng, to.lat, to.lng).catch(() => null);
    if (r) return { seconds: r.seconds, meters: r.meters, source: 'apple' };
  }
  try {
    const r = await api.get<{ distance_m: number; duration_s: number; source: 'osrm' | 'estimate' }>(`/v1/route?from=${from.lat},${from.lng}&to=${to.lat},${to.lng}`);
    return { seconds: r.duration_s, meters: r.distance_m, source: r.source };
  } catch {
    return null;
  }
}
